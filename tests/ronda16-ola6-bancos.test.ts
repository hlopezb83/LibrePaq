import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { db } from '../src/server/connection';
import { initDatabase } from '../src/server/schema';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { createPolizaTransaction } from '../src/server/repositories/polizas.repo';
import { addBankStatementLinesTransaction, unmatchBankLineTransaction } from '../src/server/repositories/bank.repo';
import { ensureBankN1MatchesTable } from '../src/server/repositories/bank-n1.repo';
import { reclassifyAccountMovements } from '../src/server/repositories/polizas-reclassify.repo';
import { buildSqliteReconRows, type SqliteBookRow } from '../src/server/repositories/bank-reconciliation-helpers';
import { parseBankStatementCsv } from '../src/shared/csv-bank-parser';
import { buildHeaderColumnMap, netCargoAbono } from '../src/shared/csv-bank-columns';
import { bankLineDedupKey, isOnOrBeforeCutoff } from '../src/shared/engine/bank-line-dedup';
import { buildBankLinePolizaPlan } from '../src/shared/engine/bank-poliza-plan.engine';
import { getSeedAccountsForPreset } from '../src/shared/catalogs/base-accounts.seed';
import { deduplicateBankLinesByOccurrence, buildBankReconciliationViewRows } from '../src/lib/supabase/supabase-bank-helpers';
import { bankLineIsCovered, bankLinePendingAmounts } from '../src/shared/engine/bank-reconciliation-validation.engine';
import { computeBankReconciliationProof } from '../src/views/fiscal-bancos/BankReconciliationExport';
import type { Account, BankReconciliationResponse, BankStatementLine, Poliza } from '../src/shared/types';

describe('P0-20 csv-bank-parser: cargo/abono antes de monto', () => {
  test('encabezados "Monto Cargo"/"Monto Abono" se detectan como cargo/abono, no como monto', () => {
    const map = buildHeaderColumnMap(['Fecha', 'Descripcion', 'Monto Cargo', 'Monto Abono']);
    expect(map).not.toBeNull();
    expect(map!.cargoIdx).toBe(2);
    expect(map!.abonoIdx).toBe(3);
    expect(map!.montoIdx).toBe(-1);
    expect(map!.tipoIdx).toBe(-1);
  });

  test('CSV con Importe Cargo / Importe Abono no pierde cargos ni mezcla signos', () => {
    const csv = [
      'Fecha,Concepto,Importe Cargo,Importe Abono',
      '2026-10-05,Pago proveedor,"1,500.00",',
      '2026-10-06,Deposito cliente,,"2,300.50"',
      '2026-10-07,Reverso,(100.00),'
    ].join('\n');
    const rows = parseBankStatementCsv(csv, '2026-10-01');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ cargoBanco: 1500, abonoBanco: 0 });
    expect(rows[1]).toMatchObject({ cargoBanco: 0, abonoBanco: 2300.5 });
    expect(rows[2]).toMatchObject({ cargoBanco: 100, abonoBanco: 0 });
  });

  test('cargo y abono en la misma fila se netean (cargo XOR abono)', () => {
    expect(netCargoAbono(100, 100)).toBeNull();
    expect(netCargoAbono(150, 50)).toEqual({ cargoBanco: 100, abonoBanco: 0 });
    expect(netCargoAbono(0, 75.25)).toEqual({ cargoBanco: 0, abonoBanco: 75.25 });
    const csv = 'Fecha,Concepto,Cargos,Abonos\n2026-10-05,Mixto,500.00,200.00';
    const rows = parseBankStatementCsv(csv, '2026-10-01');
    expect(rows[0]).toMatchObject({ cargoBanco: 300, abonoBanco: 0 });
  });

  test('encabezado clásico Cargo/Abono/Saldo y columna Monto + Tipo siguen funcionando', () => {
    const a = parseBankStatementCsv('Fecha,Concepto,Cargo,Abono,Saldo\n05/10/2026,Comision,10.00,,990.00', '2026-10-01');
    expect(a[0]).toMatchObject({ cargoBanco: 10, abonoBanco: 0 });
    const b = parseBankStatementCsv('Fecha,Concepto,Monto,Tipo\n2026-10-05,Retiro,200.00,C\n2026-10-06,Dep,300.00,A', '2026-10-01');
    expect(b[0]).toMatchObject({ cargoBanco: 200, abonoBanco: 0 });
    expect(b[1]).toMatchObject({ cargoBanco: 0, abonoBanco: 300 });
  });
});

describe('P0-21 deduplicación incluye referencia (paridad SQLite)', () => {
  const base = { fecha: '2026-10-05', descripcion: 'SPEI recibido', cargoBanco: 0, abonoBanco: 1000 };

  test('mismas fecha/desc/importe con referencias distintas NO se deduplican', () => {
    const existing = [{ fecha: '2026-10-05', referencia: 'REF-A', descripcion: 'SPEI recibido', cargo_banco: 0, abono_banco: 1000 }];
    const out = deduplicateBankLinesByOccurrence(
      [
        { ...base, referencia: 'REF-A' },
        { ...base, referencia: 'REF-B' }
      ],
      existing
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.referencia).toBe('REF-B');
  });

  test('referencias sintéticas (MOV-BANCO, vacía) equivalen entre sí', () => {
    const existing = [{ fecha: '2026-10-05', referencia: 'MOV-BANCO', descripcion: 'SPEI recibido', cargo_banco: 0, abono_banco: 1000 }];
    const out = deduplicateBankLinesByOccurrence([{ ...base, referencia: '' }], existing);
    expect(out).toHaveLength(0);
  });

  test('conserva repetidos legítimos con misma referencia por conteo de ocurrencias', () => {
    const existing = [{ fecha: '2026-10-05', referencia: 'REF-A', descripcion: 'SPEI recibido', cargo_banco: 0, abono_banco: 1000 }];
    const out = deduplicateBankLinesByOccurrence(
      [{ ...base, referencia: 'ref-a' }, { ...base, referencia: 'REF-A' }],
      existing
    );
    expect(out).toHaveLength(1);
  });

  test('llave compartida con SQLite: misma función', () => {
    expect(bankLineDedupKey({ fecha: '2026-10-05T00:00', referencia: ' ref-a ', descripcion: 'A  B', cargoBanco: 1, abonoBanco: 0 })).toBe(
      '2026-10-05|REF-A|a b|1.00|0.00'
    );
  });
});

describe('P1-07 corte histórico <= (ejercicio, periodo)', () => {
  test('isOnOrBeforeCutoff', () => {
    expect(isOnOrBeforeCutoff(2025, 12, 2026, 3)).toBe(true);
    expect(isOnOrBeforeCutoff(2026, 3, 2026, 3)).toBe(true);
    expect(isOnOrBeforeCutoff(2026, 2, 2026, 3)).toBe(true);
    expect(isOnOrBeforeCutoff(2026, 4, 2026, 3)).toBe(false);
    expect(isOnOrBeforeCutoff(2027, 1, 2026, 12)).toBe(false);
  });

  const line = (id: string, ejercicio: number, periodo: number): BankStatementLine => ({
    id, companyId: 'c', accountId: 'a', fecha: `${ejercicio}-${String(periodo).padStart(2, '0')}-10`, ejercicio, periodo,
    referencia: 'R', descripcion: 'D', cargoBanco: 0, abonoBanco: 10, matchedMovementId: null, matchedPolizaFolio: null
  });

  test('conserva el saldo nominal USD y distingue el reparto completo del cruce individual', () => {
    const deposit = { ...line('d', 2026, 3), abonoBanco: 93546.8, usdApplied: 8259.55 };
    const charge = { ...line('c', 2026, 3), cargoBanco: 191.8, abonoBanco: 0, usdApplied: 191.8 };
    expect(bankLinePendingAmounts(deposit)).toEqual({ cargo: 0, abono: 85287.25 });
    expect(bankLineIsCovered(deposit)).toBe(false);
    expect(bankLineIsCovered(charge)).toBe(true);
    expect(charge.matchedMovementId).toBeNull();
  });

  test('buildSqliteReconRows excluye líneas y libros posteriores al corte', () => {
    const book = (id: string, ejercicio: number, periodo: number): SqliteBookRow => ({
      movement_id: id, poliza_id: `p_${id}`, poliza_folio: 'X #1', fecha: '2026-01-01', ejercicio, periodo,
      referencia: '', concepto: '', cargo: 10, abono: 0
    });
    const res = buildSqliteReconRows({
      allMappedLines: [line('l1', 2026, 2), line('l2', 2026, 3), line('l3', 2026, 4), line('l4', 2027, 1)],
      bookRows: [book('m1', 2025, 12), book('m2', 2026, 3), book('m3', 2026, 5)],
      matchedMovementIds: new Set(),
      n1MovsByLineId: new Map(),
      ejercicio: 2026,
      periodo: 3
    });
    expect(res.statementLines.map((l) => l.id)).toEqual(['l1', 'l2']);
    expect(res.bookMovements.map((b) => b.movementId)).toEqual(['m1', 'm2']);
  });

  test('buildBankReconciliationViewRows (Supabase) aplica el mismo corte', () => {
    const mkPoliza = (id: string, ejercicio: number, periodo: number): Poliza =>
      ({
        id, companyId: 'c', tipo: 'INGRESO', folio: 1, fecha: '2026-01-01', ejercicio, periodo, concepto: 'x',
        movements: [{ id: `m_${id}`, accountId: 'a', accountCode: '102-01-001', cargo: 10, abono: 0, referencia: '', concepto: '' }]
      }) as unknown as Poliza;
    const res = buildBankReconciliationViewRows({
      allMappedLines: [line('l1', 2026, 3), line('l2', 2026, 4), { ...line('otro', 2026, 3), accountId: 'otro-001' }],
      allPolizas: [
        mkPoliza('p1', 2026, 3), mkPoliza('p2', 2026, 4), mkPoliza('p3', 2025, 12),
        { ...mkPoliza('p4', 2026, 3), movements: mkPoliza('p4', 2026, 3).movements.map(
          m => ({ ...m, accountId: 'otro-001' })
        ) }
      ],
      n1MatchedIds: new Set(),
      accountId: 'a',
      currentYear: 2026,
      currentPeriod: 3
    });
    expect(res.statementLines.map((l) => l.id)).toEqual(['l1']);
    expect(res.bookMovements.map((b) => b.polizaId).sort()).toEqual(['p1', 'p3']);
  });
});

describe('P1-08 / P2-07 repositorios SQLite', () => {
  let companyId = '';
  let company: ReturnType<typeof createCompanyRecord>;
  let bankAccountId = '';

  beforeAll(() => {
    initDatabase();
    company = createCompanyRecord({
      name: 'R16 O6 BANCOS SA DE CV', rfc: 'RSB2001019K2', regimenFiscal: '601', codigoPostal: '64000',
      currentYear: 2026, currentPeriod: 10, initialBankName: 'BBVA', initialBankAccount: '0194',
      initialBankBalance: 0, createOpeningEntry: false
    });
    companyId = company.id;
    bankAccountId = `${companyId}_102-01-001`;
    ensureBankN1MatchesTable(db);
  });

  afterAll(() => {
    if (companyId) deleteCompanyRecord(companyId);
  });

  test('P1-08: reclasificar cuenta NO 102 limpia bank_statement_matches por bank_line_id (incluye hermanos N-a-1)', () => {
    const recon = addBankStatementLinesTransaction(company, bankAccountId, [
      { fecha: '2026-10-05', referencia: 'N1-REF', descripcion: 'Deposito N a 1', cargoBanco: 0, abonoBanco: 300 }
    ]);
    const lineId = recon!.statementLines[0]!.id;
    const pol = (monto: number, ref: string) =>
      createPolizaTransaction({
        companyId, ejercicio: 2026, periodo: 10, tipo: 'INGRESO', fecha: '2026-10-05', concepto: ref,
        cfdiUuid: null, origin: 'MANUAL',
        movements: [
          { accountId: `${companyId}_208-01-001`, cargo: monto, abono: 0, referencia: ref },
          { accountId: `${companyId}_401-01-001`, cargo: 0, abono: monto, referencia: ref }
        ]
      });
    pol(100, 'N1-A');
    pol(200, 'N1-B');
    const movs = db
      .query(`SELECT m.id as id, m.poliza_id as poliza_id, m.referencia as ref FROM poliza_movements m INNER JOIN polizas p ON p.id = m.poliza_id WHERE p.company_id = ? AND m.account_id = ?`)
      .all(companyId, `${companyId}_208-01-001`) as Array<{ id: string; poliza_id: string; ref: string }>;
    expect(movs.length).toBeGreaterThanOrEqual(2);
    const first = movs.find((m) => m.ref === 'N1-A')!;
    const second = movs.find((m) => m.ref === 'N1-B')!;
    db.prepare('UPDATE bank_statement_lines SET matched_movement_id = ? WHERE id = ?').run(first.id, lineId);
    const ins = db.prepare('INSERT INTO bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount) VALUES (?, ?, ?, ?, ?, ?)');
    ins.run('bsm_t1', companyId, lineId, first.id, first.poliza_id, 100);
    ins.run('bsm_t2', companyId, lineId, second.id, second.poliza_id, 200);

    // Cuenta origen 208 (NO 102): antes no se limpiaba nada.
    reclassifyAccountMovements({
      companyId, fromAccountId: `${companyId}_208-01-001`, toAccountId: `${companyId}_601-01-001`, ejercicio: 2026,
      periodFrom: 10, periodTo: 10
    });
    const left = db.query('SELECT COUNT(*) as n FROM bank_statement_matches WHERE bank_line_id = ?').get(lineId) as { n: number };
    expect(left.n).toBe(0);
    const lineRow = db.query('SELECT matched_movement_id FROM bank_statement_lines WHERE id = ?').get(lineId) as { matched_movement_id: string | null };
    expect(lineRow.matched_movement_id).toBeNull();
  });

  test('P2-07: unmatch recalcula la conciliación en el periodo de la línea', () => {
    addBankStatementLinesTransaction(company, bankAccountId, [
      { fecha: '2026-08-12', referencia: 'AGO-1', descripcion: 'Linea agosto', cargoBanco: 40, abonoBanco: 0 }
    ]);
    const row = db.query("SELECT id FROM bank_statement_lines WHERE company_id = ? AND referencia = 'AGO-1'").get(companyId) as { id: string };
    const res = unmatchBankLineTransaction(row.id);
    expect(res.found).toBe(true);
    expect(res.reconciliation?.ejercicio).toBe(2026);
    expect(res.reconciliation?.periodo).toBe(8);
  });
});

describe('P2-07 cargo XOR abono en póliza desde línea bancaria', () => {
  const accounts = getSeedAccountsForPreset('SAT_STANDARD').map((a, i) => ({ ...a, id: `acc_${i}`, companyId: 'c' })) as Account[];
  const bank = accounts.find((a) => a.code.startsWith('102') && a.isAffectable)!;
  const base = { accounts, accountId: bank.id, referencia: 'R', descripcion: 'D' };

  test('rechaza cargo y abono simultáneos o ambos en cero', () => {
    expect(() => buildBankLinePolizaPlan({ ...base, cargoBanco: 10, abonoBanco: 10 })).toThrow();
    expect(() => buildBankLinePolizaPlan({ ...base, cargoBanco: 0, abonoBanco: 0 })).toThrow();
  });

  test('acepta solo cargo o solo abono', () => {
    expect(buildBankLinePolizaPlan({ ...base, cargoBanco: 116, abonoBanco: 0 }).tipo).toBe('EGRESO');
    expect(buildBankLinePolizaPlan({ ...base, cargoBanco: 0, abonoBanco: 116 }).tipo).toBe('INGRESO');
  });
});

describe('P2-08 redondeo ±$0.05 en conciliación aritmética', () => {
  const recon = { summary: { saldoFinalLibros: 1000 } } as unknown as BankReconciliationResponse;
  const formula = (dep: number) => ({
    cargosContablesEnTransito: 0, abonosContablesEnTransito: 0, depositosBancoNoRegistrados: dep, cargosBancoNoRegistrados: 0
  }) as never;

  test('diferencia de 3 centavos se absorbe como redondeo', () => {
    const p = computeBankReconciliationProof(recon, formula(0), 1000.03);
    expect(p.isCuadrada).toBe(true);
    expect(p.redondeo).toBe(0.03);
  });

  test('diferencia exacta no genera renglón de redondeo y >5 centavos no cuadra', () => {
    expect(computeBankReconciliationProof(recon, formula(0), 1000).redondeo).toBe(0);
    const p = computeBankReconciliationProof(recon, formula(0), 1000.06);
    expect(p.isCuadrada).toBe(false);
    expect(p.redondeo).toBe(0);
  });

  test('la tarjeta muestra el renglón de redondeo ±$0.05', () => {
    const src = readFileSync('src/views/fiscal-bancos/ConciliacionArithmeticCard.tsx', 'utf8');
    expect(src).toContain('Redondeo ±$0.05');
  });
});
