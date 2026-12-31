import { expect, test } from 'bun:test';
import { db } from '../src/server/connection';
import { account, book, withBooks } from './repositorios-escenarios';
import { getAccountLedger } from '../src/server/repositories/account-ledger.repo';
import { clearBankMatchesForPolizaTx } from '../src/server/repositories/bank-match-cleanup';
import { reclassifyAccountMovements } from '../src/server/repositories/polizas-reclassify.repo';
import { setPeriodLock } from '../src/server/repositories/period-locks.repo';
import { computeMonthlyTrendFast, computeTrialBalance } from '../src/server/repositories/trial-balance.repo';
import { getPolizaById, collectPolizaCfdiUuidsRepo, syncPolizaCfdisTx, reconcileRemovedPolizaCfdisTx } from '../src/server/repositories/polizas.repo';
import { getBankClosureBalanceSqlite, isCompatibleBankMovementSign, upsertBankClosureBalanceSqlite }
  from '../src/server/repositories/bank-reconciliation-helpers';
import { addBankStatementLinesTransaction, manualMatchBankLineTransaction } from '../src/server/repositories/bank.repo';
import { insertForeignNoCfdiRecord } from '../src/server/repositories/cfdi-batch.repo';
import { getCfdiXml, getCfdiById } from '../src/server/repositories/cfdi.repo';
import { getThirdPartiesByCompany } from '../src/server/repositories/third-parties.repo';

test('Balanza y tendencias conservan centavos, orden de meses y separación por ejercicio y empresa', () => {
  withBooks(company => {
    const bank = account(company, '102');
    book(company, '102', '401', 510.11, 12, 2025);
    book(company, '102', '401', 101.02, 9);
    const receipt = book(company, '102', '401', 240.19);
    book(company, '601', '102', 11.17);
    expect(getPolizaById(receipt.id)?.movements).toHaveLength(2);
    expect(computeMonthlyTrendFast(company.id, 2026, [])).toEqual([]);
    expect(computeMonthlyTrendFast(company.id, 2026, [10, 8]).map(({ mesNombre, ...row }) => row))
      .toEqual([{ periodo: 10, ingresos: 240.19, egresos: 11.17, utilidad: 229.02 },
        { periodo: 8, ingresos: 0, egresos: 0, utilidad: 0 }]);
    const balances = computeTrialBalance(company.id, 2026, 10);
    expect(balances.find(a => a.id === bank.id)).toMatchObject({ periodCharges: 240.19, periodCredits: 11.17 });
    withBooks(other => {
      expect(computeMonthlyTrendFast(other.id, 2026, [10])[0]?.utilidad).toBe(0);
    });
  });
});

test('La captura de saldo de banco mantiene los demás meses al editar y retirar el cierre', () => {
  withBooks(company => {
    const bank = account(company, '102');
    const read = (month: number) => getBankClosureBalanceSqlite(db, company.id, bank.id, 2026, month);
    const write = (month: number, amount: number | null) =>
      upsertBankClosureBalanceSqlite(db, company.id, bank.id, 2026, month, amount);
    expect(read(10)).toBeNull();
    write(10, 450.75);
    write(9, 310.21);
    expect(read(10)).toBe(450.75);
    write(10, 0);
    expect(read(10)).toBe(0);
    write(10, null);
    expect(read(10)).toBeNull();
    expect(read(9)).toBe(310.21);
  });
});

test('Un depósito conciliado manualmente queda aplicado una sola vez', () => {
  withBooks(company => {
    const bank = account(company, '102');
    book(company, '102', '401', 42.09);
    const lines = [{ fecha: '2026-10-08', referencia: 'SPEI-0042', descripcion: 'Servicio', abonoBanco: 42.09 }];
    addBankStatementLinesTransaction(company, bank.id, lines);
    const first = addBankStatementLinesTransaction(company, bank.id, lines);
    expect(first?.statementLines).toHaveLength(1);
    const line = first!.statementLines[0]!.id;
    const movement = first!.bookMovements[0]!.movementId;
    const match = manualMatchBankLineTransaction(line, movement);
    expect(match.reconciliation?.summary).toMatchObject({ movimientosConciliados: 1,
      movimientosPendientesBanco: 0, movimientosPendientesLibros: 0, totalDepositosBanco: 42.09 });
    expect(() => manualMatchBankLineTransaction(line, movement)).toThrow();
  });
});

test('El signo del retiro es opuesto en libros y no se acepta una línea con ambos signos', () => {
  const row = { cargoBanco: 42.09, abonoBanco: 0, cargoContable: 0, abonoContable: 42.09 };
  expect(isCompatibleBankMovementSign(row)).toEqual({
    compatible: true, direction: 'WITHDRAWAL', bankAmountCents: 4209, bookAmountCents: 4209,
  });
  expect(isCompatibleBankMovementSign({ ...row, abonoBanco: 42.09 }).compatible).toBe(false);
});

test('Gasto extranjero sin XML guarda el proveedor y rechaza una paridad ausente sin otra alta', () => {
  withBooks(company => {
    const input = { companyId: company.id, isForeignNoCfdi: true as const, numFactExt: 'US-773',
      taxId: 'EXT-998', country: 'USA', counterpartyName: 'Transportes de prueba', conceptoPrincipal: 'Flete',
      subtotal: 570.09, moneda: 'USD', fecha: '2026-10-10' };
    const row = insertForeignNoCfdiRecord(company, { ...input, tipoCambio: 17.2651 });
    expect(row).toMatchObject({ companyId: company.id, moneda: 'USD', tipoCambio: 17.2651, polizaId: null });
    expect(getCfdiXml(row.id)).toBe('');
    expect(getCfdiXml('sin-documento')).toBeNull();
    expect(() => insertForeignNoCfdiRecord(company, input)).toThrow();
    expect(getThirdPartiesByCompany(company.id).filter(t => t.nombre === input.counterpartyName)).toHaveLength(1);
  });
});
test('La baja de uno de dos vínculos conserva la póliza restante y la última libera el comprobante', () => {
  withBooks(company => {
    const doc = insertForeignNoCfdiRecord(company, { companyId: company.id, isForeignNoCfdi: true,
      numFactExt: 'EXT-771', counterpartyName: 'Servicios de prueba', conceptoPrincipal: 'Servicio',
      fecha: '2026-10-08', subtotal: 10, moneda: 'USD', tipoCambio: 17 });
    const first = book(company, '601', '201', 170);
    const last = book(company, '201', '102', 170);
    const ids = collectPolizaCfdiUuidsRepo(' ' + doc.uuid, [doc.uuid.toLowerCase()], [{ cfdiUuid: doc.uuid }]);
    expect(ids).toEqual([doc.uuid.toUpperCase()]);
    db.transaction(() => {
      syncPolizaCfdisTx(db, company.id, first.id, [], ids);
      syncPolizaCfdisTx(db, company.id, last.id, [], ids);
      expect(getCfdiById(doc.id)?.polizaId).toBe(last.id);
      db.prepare('DELETE FROM poliza_cfdis WHERE company_id = ? AND poliza_id = ?').run(company.id, last.id);
      reconcileRemovedPolizaCfdisTx(db, company.id, last.id, ids);
      expect(getCfdiById(doc.id)?.polizaId).toBe(first.id);
      syncPolizaCfdisTx(db, company.id, first.id, ids, []);
      expect(getCfdiById(doc.id)?.polizaId).toBeNull();
    })();
  });
});

test('El auxiliar reúne subcuentas con y sin enlaces de catálogo en el mismo orden y sin cuentas ajenas', () => {
  withBooks(company => {
    const first = book(company, '102', '401', 31.25, 9);
    const last = book(company, '601', '102', 12.99);
    book(company, '105', '401', 25);
    const parent = computeTrialBalance(company.id, 2026, 9).find(a => a.code === '102-00-000')!;
    const read = () => getAccountLedger(company.id, parent.id, 2026, 10, 9);
    const linked = read()!;
    expect(linked.entries.map(e => [e.polizaId, e.runningBalance])).toEqual([[first.id, 31.25], [last.id, 18.26]]);
    expect(linked).toMatchObject({ periodo: 9, totalCharges: 31.25, totalCredits: 12.99 });
    db.prepare("UPDATE accounts SET parent_code = NULL WHERE company_id = ? AND code LIKE '102-%'").run(company.id);
    expect(read()?.entries).toEqual(linked.entries);
  });
});

test('Una conciliación compartida protege los dos periodos al reclasificar o editar y permite reintentar al abrirlos', () => {
  withBooks(company => {
    const id = company.id;
    const sep = book(company, '102', '401', 30, 9);
    const oct = book(company, '102', '401', 20);
    const bank = account(company, '102');
    const line = crypto.randomUUID();
    db.prepare(`INSERT INTO bank_statement_lines
      (id, company_id, account_id, fecha, ejercicio, periodo, referencia, descripcion, abono_banco, matched_movement_id)
      VALUES (?, ?, ?, '2026-09-10', 2026, 9, 'SPEI', 'Dos facturas', 50, ?)`).run(line, id, bank.id, sep.movements[0]!.id);
    const link = db.prepare(`INSERT INTO bank_statement_matches
      (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount) VALUES (?, ?, ?, ?, ?, ?)`);
    for (const p of [sep, oct]) link.run(crypto.randomUUID(), id, line, p.movements[0]!.id, p.id, p.movements[0]!.cargo);
    const matches = () => db.query('SELECT * FROM bank_statement_matches WHERE bank_line_id = ? ORDER BY id').all(line);
    const direct = () => db.query('SELECT matched_movement_id FROM bank_statement_lines WHERE id = ?').get(line);
    const change = () => reclassifyAccountMovements({
      companyId: id, ejercicio: 2026, periodFrom: 9, periodTo: 9,
      fromAccountId: bank.id, toAccountId: account(company, '105').id
    });
    const bankAccount = (journalId: string) => getPolizaById(journalId)?.movements.find(m => m.cargo > 0)?.accountId;
    const before = matches();
    expect(before).toHaveLength(2);
    setPeriodLock(id, 2026, 10, true);
    for (const run of [change, () => clearBankMatchesForPolizaTx(db, sep.id)]) {
      expect(run).toThrow(/Octubre 2026.*CERRADO/i);
      expect(matches()).toEqual(before);
      expect(direct()).toEqual({ matched_movement_id: sep.movements[0]!.id });
      expect(bankAccount(sep.id)).toBe(bank.id);
    }
    setPeriodLock(id, 2026, 10, false);
    expect(change()).toEqual({ updatedMovementsCount: 1, affectedPolizasCount: 1 });
    expect(matches()).toEqual([]);
    expect(direct()).toEqual({ matched_movement_id: null });
    expect(bankAccount(oct.id)).toBe(bank.id);
    expect(bankAccount(sep.id)).toBe(account(company, '105').id);
  });
});
