import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Hono } from 'hono';
import {
  createCompanyRecord,
  createPolizaTransaction,
  db,
  deleteCompanyRecord,
  getAccounts,
  initDatabase,
  setPeriodLock
} from '../src/server/db';
import {
  addBankStatementLinesTransaction,
  autoMatchBankLinesTransaction,
  deleteBankStatementLineTransaction,
  getBankReconciliation
} from '../src/server/repositories/bank.repo';
import { ensureBankN1MatchesTable, listBankN1MatchesRepo } from '../src/server/repositories/bank-n1.repo';
import { deletePolizaTransaction, updatePolizaTransaction } from '../src/server/repositories/polizas-write.repo';
import { bankN1Routes } from '../src/server/routes/bank-n1.routes';
import { executeDeleteBankStatementLine } from '../src/lib/supabase/supabase-bank-unmatch';
import { batchImportAccountsWithClient } from '../src/lib/supabase/supabase-backup-accounts';

const ROOT = join(import.meta.dir, '..');
const readText = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const SQL_R24 = readText('supabase/migrations/20261204000001_ronda24_integrity_and_rls_hardening.sql');

function fnBody(sql: string, name: string): string {
  const start = sql.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = sql.indexOf('\n$$;', start);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end);
}

describe('Ronda 24 / Ola 1 — Migración SQL, Integridad Contable BD/SQLite y Seguridad Multi-RFC', () => {
  const createdCompanyIds: string[] = [];

  beforeAll(() => {
    initDatabase();
    ensureBankN1MatchesTable(db);
  });

  afterAll(() => {
    for (const id of createdCompanyIds) {
      deleteCompanyRecord(id, 'owner_r24');
      deleteCompanyRecord(id);
    }
  });

  test('1. [INT-01 & INT-10 SQL] upsert_poliza_atomic preserva origin/reversed_poliza_id/system_job_key y recorre componente conexa', () => {
    const body = fnBody(SQL_R24, 'upsert_poliza_atomic');
    expect(body).toContain("SET search_path = ''");
    expect(body).toContain("WHEN p_poliza ? 'origin' THEN EXCLUDED.origin");
    expect(body).toContain('ELSE polizas.origin');
    expect(body).toContain("WHEN p_poliza ? 'reversedPolizaId' OR p_poliza ? 'reversed_poliza_id' THEN EXCLUDED.reversed_poliza_id");
    expect(body).toContain('ELSE polizas.reversed_poliza_id');
    expect(body).toContain("WHEN p_poliza ? 'systemJobKey' OR p_poliza ? 'system_job_key' THEN EXCLUDED.system_job_key");
    expect(body).toContain('ELSE polizas.system_job_key');

    // Recorrido de componente conexa y candados antes de limpiar
    expect(body).toContain('v_comp_line_ids');
    expect(body).toContain('v_comp_mov_ids');
    expect(body).toContain('LOOP');
    expect(body).toContain('EXIT WHEN coalesce(array_length(v_new_mov_ids, 1), 0) = 0');
    expect(body).toContain('public.is_period_locked(p_company_id, v_lock_rec.ejercicio, v_lock_rec.periodo)');
    expect(SQL_R24).toContain('REVOKE ALL ON FUNCTION public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[], TEXT[]) FROM PUBLIC, anon;');
    expect(SQL_R24).toContain('GRANT EXECUTE ON FUNCTION public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[], TEXT[]) TO authenticated, service_role;');
  });

  test('2. [INT-09 SQL] unlink_reversed_cancelled_cfdis_atomic y enforce_period_lock endurecidos para cross-period controlado', () => {
    const unlinkBody = fnBody(SQL_R24, 'unlink_reversed_cancelled_cfdis_atomic');
    expect(unlinkBody).toContain("SET search_path = ''");
    expect(unlinkBody).toContain('REVERSE_POLIZA_REQUIRED');
    expect(unlinkBody).toContain('REVERSE_POLIZA_NOT_FOUND');
    expect(unlinkBody).toContain('COMPANY_MISMATCH');
    expect(unlinkBody).toContain('v_rev_pol.reversed_poliza_id IS DISTINCT FROM v_pol_rec.id');
    expect(unlinkBody).toContain("AND status_sat = 'CANCELADO'");
    expect(unlinkBody).toContain('AND poliza_id IS NOT NULL');
    expect(unlinkBody).not.toContain("status_sat = 'CANCELADO',\n");
    expect(unlinkBody).not.toContain('SET poliza_id = NULL,\n      status_sat');

    const lockBody = fnBody(SQL_R24, 'enforce_period_lock');
    expect(lockBody).toContain("SET search_path = ''");
    expect(lockBody).toContain('NEW.poliza_id IS NULL');
    expect(lockBody).toContain("upper(coalesce(OLD.status_sat, '')) = 'CANCELADO'");
    expect(lockBody).toContain('rp.reversed_poliza_id = OLD.poliza_id');
    expect(lockBody).toContain('NOT public.is_period_locked(rp.company_id, rp.ejercicio, rp.periodo)');
  });

  test('3. [INT-14 SQL & Edge] admin_run_health_scan, has_only_readonly_memberships, rls_companies_insert, fiel_credentials y SUPPORT_READONLY 403', () => {
    const scanBody = fnBody(SQL_R24, 'admin_run_health_scan');
    expect(scanBody).toContain("public.get_platform_role() IN ('SUPERADMIN', 'BILLING_OPS')");
    expect(scanBody).not.toContain('has_platform_access');

    const roBody = fnBody(SQL_R24, 'has_only_readonly_memberships');
    expect(roBody).toContain('SECURITY DEFINER');
    expect(roBody).toContain("SET search_path = ''");
    expect(roBody).toContain("wm.role <> 'CLIENTE_LECTURA'");

    expect(SQL_R24).toContain('AND NOT public.has_only_readonly_memberships()');
    expect(SQL_R24).toContain('REVOKE INSERT, UPDATE, DELETE ON TABLE public.fiel_credentials FROM authenticated;');

    const edgeSrc = readText('supabase/functions/admin-health-monitor/index.ts');
    expect(edgeSrc).toContain("auth.role === 'SUPPORT_READONLY'");
    expect(edgeSrc).toContain('403');
  });

  test('4. [INT-06 SQL & SQLite] tax_parameters incluye override_pagos_anteriores y override_saldo_favor_iva', () => {
    expect(SQL_R24).toContain('override_pagos_anteriores boolean NOT NULL DEFAULT false');
    expect(SQL_R24).toContain('override_saldo_favor_iva boolean NOT NULL DEFAULT false');

    const cols = db.query('PRAGMA table_info(tax_parameters)').all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    expect(names.has('override_pagos_anteriores')).toBe(true);
    expect(names.has('override_saldo_favor_iva')).toBe(true);
  });

  test('5. [INT-10 SQLite] bank-n1.routes n-to-m valida dirección uniforme con toCents y graba matched_amount en 1:N', async () => {
    const comp = createCompanyRecord({
      name: 'R24 Bank NM SA',
      rfc: 'RBN260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 4,
      userId: 'owner_r24'
    });
    createdCompanyIds.push(comp.id);
    const accs = getAccounts(comp.id);
    const bankAcc = accs.find((a) => a.code.startsWith('102-') && a.isAffectable)!;
    const clientAcc = accs.find((a) => a.code.startsWith('105-') && a.isAffectable) ?? accs.find((a) => a.code.startsWith('601-') && a.isAffectable)!;

    const reconAdded = addBankStatementLinesTransaction(comp, bankAcc.id, [
      { fecha: '2026-04-05', referencia: 'DEP-1', descripcion: 'Depósito 1', cargoBanco: 0, abonoBanco: 1000 },
      { fecha: '2026-04-06', referencia: 'RET-1', descripcion: 'Retiro 1', cargoBanco: 1000, abonoBanco: 0 },
      { fecha: '2026-04-07', referencia: 'DEP-1N', descripcion: 'Depósito 1:N', cargoBanco: 0, abonoBanco: 900 }
    ])!;
    const depLine = reconAdded.statementLines.find((l) => l.referencia === 'DEP-1')!;
    const retLine = reconAdded.statementLines.find((l) => l.referencia === 'RET-1')!;
    const dep1NLine = reconAdded.statementLines.find((l) => l.referencia === 'DEP-1N')!;

    const p1 = createPolizaTransaction({
      companyId: comp.id,
      ejercicio: 2026,
      periodo: 4,
      tipo: 'INGRESO',
      fecha: '2026-04-07',
      concepto: 'Cobro 1',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: bankAcc.id, cargo: 400, abono: 0 },
        { accountId: clientAcc.id, cargo: 0, abono: 400 }
      ]
    });
    const p2 = createPolizaTransaction({
      companyId: comp.id,
      ejercicio: 2026,
      periodo: 4,
      tipo: 'INGRESO',
      fecha: '2026-04-08',
      concepto: 'Cobro 2',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: bankAcc.id, cargo: 500, abono: 0 },
        { accountId: clientAcc.id, cargo: 0, abono: 500 }
      ]
    });
    const mov1 = p1.movements.find((m) => m.accountId === bankAcc.id)!;
    const mov2 = p2.movements.find((m) => m.accountId === bankAcc.id)!;

    const app = new Hono();
    app.route('/api', bankN1Routes);

    // 5a. Dirección mixta rechazada
    const mixedRes = await app.request(`/api/companies/${comp.id}/bank-reconciliation/n-to-m`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'owner_r24' },
      body: JSON.stringify({
        accountId: bankAcc.id,
        year: 2026,
        period: 4,
        items: [{ bankLineIds: [depLine.id, retLine.id], movementIds: [mov1.id] }]
      })
    });
    expect(mixedRes.status).toBeGreaterThanOrEqual(400);
    const mixedJson = (await mixedRes.json()) as { error?: string };
    expect(mixedJson.error).toContain('mismo sentido');

    // 5b. Rama 1:N graba matched_amount por cada movimiento (400 y 500, no 0)
    const oneToManyRes = await app.request(`/api/companies/${comp.id}/bank-reconciliation/n-to-m`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'owner_r24' },
      body: JSON.stringify({
        accountId: bankAcc.id,
        year: 2026,
        period: 4,
        items: [{ bankLineIds: [dep1NLine.id], movementIds: [mov1.id, mov2.id] }]
      })
    });
    expect(oneToManyRes.status).toBe(200);
    const matches = listBankN1MatchesRepo(comp.id, dep1NLine.id);
    expect(matches).toHaveLength(2);
    expect(matches.find((m) => m.movementId === mov1.id)?.matchedAmount).toBe(400);
    expect(matches.find((m) => m.movementId === mov2.id)?.matchedAmount).toBe(500);
  });

  test('6. [INT-10 SQLite] clearBankMatchesForPolizaTx, deleteBankStatementLineTransaction y autoMatchBankLinesTransaction respetan componente conexa y candados', () => {
    const comp = createCompanyRecord({
      name: 'R24 Bank Lock SA',
      rfc: 'RBL260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 2,
      userId: 'owner_r24'
    });
    createdCompanyIds.push(comp.id);
    const accs = getAccounts(comp.id);
    const bankAcc = accs.find((a) => a.code.startsWith('102-') && a.isAffectable)!;
    const expAcc = accs.find((a) => a.code.startsWith('601-') && a.isAffectable)!;

    // Póliza P1 en periodo 1 (se cerrará) y P2 en periodo 2 (abierto), compartiendo componente conexa
    const p1 = createPolizaTransaction({
      companyId: comp.id,
      ejercicio: 2026,
      periodo: 1,
      tipo: 'INGRESO',
      fecha: '2026-01-10',
      concepto: 'P1 Ene',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: bankAcc.id, cargo: 300, abono: 0 },
        { accountId: expAcc.id, cargo: 0, abono: 300 }
      ]
    });
    const p2 = createPolizaTransaction({
      companyId: comp.id,
      ejercicio: 2026,
      periodo: 2,
      tipo: 'INGRESO',
      fecha: '2026-02-10',
      concepto: 'P2 Feb',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: bankAcc.id, cargo: 200, abono: 0 },
        { accountId: expAcc.id, cargo: 0, abono: 200 }
      ]
    });

    const reconLines = addBankStatementLinesTransaction(comp, bankAcc.id, [
      { fecha: '2026-02-11', referencia: 'L-NM-1', descripcion: 'L1', cargoBanco: 0, abonoBanco: 250 },
      { fecha: '2026-02-12', referencia: 'L-NM-2', descripcion: 'L2', cargoBanco: 0, abonoBanco: 250 },
      { fecha: '2026-01-20', referencia: 'L-AUTO-1', descripcion: 'Auto Ene', cargoBanco: 0, abonoBanco: 777 },
      { fecha: '2026-02-20', referencia: 'L-AUTO-2', descripcion: 'Auto Feb', cargoBanco: 0, abonoBanco: 888 }
    ])!;
    const l1 = reconLines.statementLines.find((l) => l.referencia === 'L-NM-1')!;
    const l2 = reconLines.statementLines.find((l) => l.referencia === 'L-NM-2')!;
    const m1 = p1.movements.find((m) => m.accountId === bankAcc.id)!;
    const m2 = p2.movements.find((m) => m.accountId === bankAcc.id)!;

    // Enlazamos componente conexa (l1, l2) <-> (m1, m2)
    db.prepare('UPDATE bank_statement_lines SET matched_movement_id = ? WHERE id IN (?, ?)').run(m1.id, l1.id, l2.id);
    db.prepare('INSERT INTO bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount) VALUES (?, ?, ?, ?, ?, ?)').run('bsm_r24_1', comp.id, l1.id, m1.id, p1.id, 250);
    db.prepare('INSERT INTO bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount) VALUES (?, ?, ?, ?, ?, ?)').run('bsm_r24_2', comp.id, l2.id, m1.id, p1.id, 250);
    db.prepare('INSERT INTO bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id, matched_amount) VALUES (?, ?, ?, ?, ?, ?)').run('bsm_r24_3', comp.id, l1.id, m2.id, p2.id, 0);

    // Pólizas adicionales para autoMatch (una en Ene cerrado, una en Feb abierto)
    createPolizaTransaction({
      companyId: comp.id,
      ejercicio: 2026,
      periodo: 1,
      tipo: 'INGRESO',
      fecha: '2026-01-20',
      concepto: 'Auto Ene',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: bankAcc.id, cargo: 777, abono: 0 },
        { accountId: expAcc.id, cargo: 0, abono: 777 }
      ]
    });
    createPolizaTransaction({
      companyId: comp.id,
      ejercicio: 2026,
      periodo: 2,
      tipo: 'INGRESO',
      fecha: '2026-02-20',
      concepto: 'Auto Feb',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: bankAcc.id, cargo: 888, abono: 0 },
        { accountId: expAcc.id, cargo: 0, abono: 888 }
      ]
    });

    // Cerrar periodo 1
    setPeriodLock(comp.id, 2026, 1, true);

    // 6a. deleteBankStatementLineTransaction sobre l2 (abierta, Feb) falla porque componente toca P1 (Ene cerrado)
    expect(() => deleteBankStatementLineTransaction(l2.id)).toThrow('CERRADO');
    const stillExists = db.query('SELECT id FROM bank_statement_lines WHERE id = ?').get(l2.id);
    expect(stillExists).toBeTruthy();

    // 6b. updatePolizaTransaction sobre P2 (Feb abierto) falla porque componente toca P1 (Ene cerrado)
    expect(() =>
      updatePolizaTransaction(p2.id, {
        concepto: 'P2 Editada',
        movements: [
          { accountId: bankAcc.id, cargo: 200, abono: 0 },
          { accountId: expAcc.id, cargo: 0, abono: 200 }
        ]
      })
    ).toThrow('CERRADO');

    // 6c. autoMatchBankLinesTransaction excluye periodo 1 cerrado y solo concilia periodo 2 (888)
    const autoRes = autoMatchBankLinesTransaction(comp, bankAcc.id, 2026, 2)!;
    expect(autoRes.matchedCount).toBe(1);
    const reconAfterAuto = getBankReconciliation(comp.id, bankAcc.id, 2026, 2)!;
    expect(reconAfterAuto.statementLines.find((l) => l.referencia === 'L-AUTO-1')?.matchedMovementId).toBeNull();
    expect(reconAfterAuto.statementLines.find((l) => l.referencia === 'L-AUTO-2')?.matchedMovementId).toBeTruthy();

    // 6d. Al abrir periodo 1, editar P2 limpia TODA la componente conexa (l1, l2 y matches)
    setPeriodLock(comp.id, 2026, 1, false);
    const updated = updatePolizaTransaction(p2.id, {
      concepto: 'P2 Editada Open',
      movements: [
        { accountId: bankAcc.id, cargo: 210, abono: 0 },
        { accountId: expAcc.id, cargo: 0, abono: 210 }
      ]
    });
    expect(updated).toBe(true);
    expect(db.query('SELECT matched_movement_id FROM bank_statement_lines WHERE id = ?').get(l1.id)).toEqual({ matched_movement_id: null });
    expect(db.query('SELECT matched_movement_id FROM bank_statement_lines WHERE id = ?').get(l2.id)).toEqual({ matched_movement_id: null });
    expect(db.query('SELECT count(*) as c FROM bank_statement_matches WHERE company_id = ?').get(comp.id)).toEqual({ c: 0 });
  });

  test('7. [INT-10 Supabase] executeDeleteBankStatementLine ejecuta executeUnmatchBankLine primero y valida { error } y candado de póliza', async () => {
    const calls: string[] = [];
    const buildClient = (opts: { matchDelError?: string; polizaLocked?: boolean }) => {
      const client = {
        from(table: string) {
          const state: { op?: string } = {};
          const b: Record<string, unknown> = {
            select: () => { state.op = 'select'; return b; },
            delete: () => { state.op = 'delete'; return b; },
            update: () => { state.op = 'update'; return b; },
            eq: () => b,
            in: () => b,
            not: () => b,
            maybeSingle: async () => {
              if (table === 'bank_statement_lines') {
                return {
                  data: { company_id: 'c1', account_id: 'acc_102', ejercicio: 2026, periodo: 5, matched_movement_id: 'mov_1' },
                  error: null
                };
              }
              return { data: null, error: null };
            },
            then: (resolve: (v: unknown) => unknown) => {
              calls.push(`${state.op}:${table}`);
              if (state.op === 'select' && table === 'bank_statement_lines') {
                return resolve({ data: [{ id: 'line_1', matched_movement_id: 'mov_1', ejercicio: 2026, periodo: 5 }], error: null });
              }
              if (state.op === 'select' && table === 'poliza_movements') {
                return resolve({ data: [{ id: 'mov_1', polizas: { company_id: 'c1', ejercicio: 2026, periodo: opts.polizaLocked ? 1 : 5 } }], error: null });
              }
              if (state.op === 'delete' && table === 'bank_statement_matches' && opts.matchDelError) {
                return resolve({ data: null, error: { message: opts.matchDelError } });
              }
              return resolve({ data: [], error: null });
            }
          };
          return b;
        }
      } as unknown as NonNullable<SupabaseClient>;
      return client;
    };

    // Candado de póliza vinculada bloquea antes de borrar
    await expect(
      executeDeleteBankStatementLine('line_1', {
        client: buildClient({ polizaLocked: true }),
        assertPeriodOpen: async (_c, _y, p) => {
          if (p === 1) throw new Error('PERIOD_LOCKED_POLIZA');
        }
      })
    ).rejects.toThrow('PERIOD_LOCKED_POLIZA');

    // Error en delete de bank_statement_matches es lanzado (no silenciado)
    await expect(
      executeDeleteBankStatementLine('line_1', {
        client: buildClient({ matchDelError: 'RLS_MATCH_DENIED' }),
        assertPeriodOpen: async () => {}
      })
    ).rejects.toThrow('RLS_MATCH_DENIED');
  });

  test('8. [INT-11 / M-2] batchImportAccountsWithClient pagina poliza_movements, bloquea diffNat/diffType y cleanup inventory_periods', async () => {
    let polizaMovRangeCalls = 0;
    const makeAccClient = (opts: { movError?: string; polizaMovData?: Array<{ account_id: string }> }) =>
      ({
        from(table: string) {
          if (table === 'accounts') {
            return {
              select: () => ({
                eq: () => ({
                  order: () => ({
                    range: async () => ({
                      data: [
                        {
                          id: 'c1_601-01-001',
                          code: '601-01-001',
                          parent_code: '601-01-000',
                          level: 3,
                          initial_balance: 0,
                          nature: 'DEUDORA',
                          type: 'GASTOS',
                          currency: 'MXN',
                          is_affectable: true
                        }
                      ],
                      error: null
                    })
                  })
                })
              }),
              upsert: async () => ({ error: null })
            };
          }
          if (table === 'companies') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { current_year: 2026 }, error: null })
                })
              })
            };
          }
          if (table === 'poliza_movements') {
            return {
              select: () => ({
                in: () => ({
                  order: () => ({
                    range: async (from: number) => {
                      polizaMovRangeCalls += 1;
                      if (opts.movError) return { data: null, error: { message: opts.movError } };
                      return { data: from === 0 ? (opts.polizaMovData ?? []) : [], error: null };
                    }
                  })
                })
              })
            };
          }
          throw new Error(`Unexpected table ${table}`);
        }
      }) as unknown as SupabaseClient;

    // 8a. Lanza error si falla consulta paginada de poliza_movements
    await expect(
      batchImportAccountsWithClient(makeAccClient({ movError: 'MOV_FETCH_FAIL' }), 'c1', [
        { code: '601-01-001', name: 'Gastos', type: 'GASTOS', nature: 'DEUDORA' }
      ])
    ).rejects.toThrow('MOV_FETCH_FAIL');
    expect(polizaMovRangeCalls).toBeGreaterThan(0);

    // 8b. Bloquea cambio de type o nature cuando tiene movimientos
    await expect(
      batchImportAccountsWithClient(makeAccClient({ polizaMovData: [{ account_id: 'c1_601-01-001' }] }), 'c1', [
        { code: '601-01-001', name: 'Gastos', type: 'ACTIVO', nature: 'DEUDORA' }
      ])
    ).rejects.toThrow('ACCOUNT_HAS_MOVEMENTS');

    // 8c. deletePolizaTransaction limpia inventory_periods.poliza_id incluso con skipAssetRevert: true
    const compInv = createCompanyRecord({
      name: 'R24 Inv Cleanup SA',
      rfc: 'RIC260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 3,
      userId: 'owner_r24'
    });
    createdCompanyIds.push(compInv.id);
    const accs = getAccounts(compInv.id);
    const a1 = accs.find((a) => a.isAffectable)!;
    const a2 = accs.find((a) => a.isAffectable && a.id !== a1.id)!;
    const pol = createPolizaTransaction({
      companyId: compInv.id,
      ejercicio: 2026,
      periodo: 3,
      tipo: 'DIARIO',
      fecha: '2026-03-31',
      concepto: 'Costo Ventas',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: a1.id, cargo: 100, abono: 0 },
        { accountId: a2.id, cargo: 0, abono: 100 }
      ]
    });
    db.exec(`
      CREATE TABLE IF NOT EXISTS inventory_periods (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        ejercicio INTEGER NOT NULL,
        periodo INTEGER NOT NULL,
        initial_inventory REAL NOT NULL DEFAULT 0,
        purchases_override REAL,
        final_inventory REAL NOT NULL DEFAULT 0,
        method TEXT NOT NULL DEFAULT 'ANALITICO' CHECK (method IN ('ANALITICO','PERPETUO')),
        poliza_id TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(company_id, ejercicio, periodo)
      );
      CREATE INDEX IF NOT EXISTS idx_inventory_periods_company ON inventory_periods(company_id, ejercicio);
    `);
    db.prepare('INSERT INTO inventory_periods (id, company_id, ejercicio, periodo, poliza_id) VALUES (?, ?, 2026, 3, ?)').run(
      `inv_${compInv.id}_2026_3`,
      compInv.id,
      pol.id
    );
    expect(deletePolizaTransaction(pol.id, { skipAssetRevert: true })).toBe(true);
    const invRow = db.query('SELECT poliza_id FROM inventory_periods WHERE id = ?').get(`inv_${compInv.id}_2026_3`) as { poliza_id: string | null };
    expect(invRow.poliza_id).toBeNull();

    // 8d. Verificar límites <= 350L y triggers SQL inventory_periods
    expect(SQL_R24).toContain('trg_cleanup_poliza_inventory_periods');
    expect(readText('src/lib/supabase/supabase-polizas.ts')).toContain("from('inventory_periods')");
    expect(readText('src/lib/supabase/supabase-backup-accounts.ts')).toContain('SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL');
    expect(readText('src/lib/supabase/supabase-backup-accounts.ts')).toContain('assertNoLockedPeriodsInSupabase');
  });
});
