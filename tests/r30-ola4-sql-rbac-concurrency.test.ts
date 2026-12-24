import { readAjustesComponent } from './ajustes-codigo';
import { readPolizaComponent } from './polizas-codigo';
import './setup-test-db';
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { AccountingInvariantError } from '../src/shared/accounting-engine';
import {
  createCompanyRecord,
  db,
  initDatabase,
  setPeriodLock
} from '../src/server/db';
import { inviteWorkspaceMemberRepo } from '../src/server/repositories/workspace-members.repo';
import { accountsRoutes } from '../src/server/routes/accounts.routes';
import { supabase } from '../src/lib/supabase';
import { persistAutoPolizaWithClient } from '../src/lib/supabase/supabase-cfdi-poliza-persist';
import { supabasePolizas } from '../src/lib/supabase/supabase-polizas';
import { supabaseAnnualTax } from '../src/lib/supabase/supabase-annual-tax';
import { supabaseBank } from '../src/lib/supabase/supabase-bank';
import { supabaseCompaniesAndAccounts } from '../src/lib/supabase/supabase-companies-accounts';

const ROOT = join(import.meta.dir, '..');
const readText = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const SQL_R30 = readText('supabase/migrations/20261208000001_ronda30_rpc_rbac_and_locks.sql');

const restores: Array<() => void> = [];
afterEach(() => {
  while (restores.length > 0) {
    restores.pop()?.();
  }
});

describe('Ronda 30 Ola 4 — SQL RBAC, Integridad Cloud, Rutas Locales y Concurrencia', () => {
  test('1. Verificación estructural de migración 20261208000001 (AL-03, AL-10, AL-12, BA-02)', () => {
    // AUD-AL-03: p_deductible_pct en upsert_poliza_atomic + drop sobrecarga previa + enforce_period_lock
    expect(SQL_R30).toContain('DROP FUNCTION IF EXISTS public.upsert_poliza_atomic(TEXT, JSONB, JSONB, TEXT[], TEXT[]);');
    expect(SQL_R30).toContain('p_deductible_pct NUMERIC DEFAULT NULL');
    expect(SQL_R30).toContain("ARRAY['poliza_id', 'deductible_pct']");

    // AUD-AL-10: CIERRE_ANUAL o periodo 13 exige rol CONTADOR
    expect(SQL_R30).toContain("upper(coalesce(v_origin, '')) = 'CIERRE_ANUAL'");
    expect(SQL_R30).toContain('v_periodo = 13');
    expect(SQL_R30).toContain("public.has_company_role(p_company_id, 'CONTADOR')");

    // AUD-AL-12: trigger period_locks sobre annual_tax_snapshots
    expect(SQL_R30).toContain('trg_enforce_period_lock_annual_tax_snapshots');
    expect(SQL_R30).toContain('BEFORE INSERT OR UPDATE OR DELETE ON public.annual_tax_snapshots');

    // AUD-BA-02: restore_company_backup_atomic endurecido con SET search_path = ''
    const restoreIdx = SQL_R30.indexOf('CREATE OR REPLACE FUNCTION public.restore_company_backup_atomic');
    expect(restoreIdx).toBeGreaterThan(-1);
    const restoreBody = SQL_R30.slice(restoreIdx);
    expect(restoreBody).toContain("SET search_path = ''");
    expect(restoreBody).not.toContain('SET search_path = public');
    expect(restoreBody).toContain('pg_catalog.set_config');
    expect(restoreBody).toContain('pg_catalog.to_regclass');
    expect(restoreBody).toContain('pg_catalog.pg_tables');
  });

  test('2. [AUD-AL-03] persistAutoPolizaWithClient envía p_deductible_pct al RPC y omite UPDATE post-RPC', async () => {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const cfdiUpdates: Array<Record<string, unknown>> = [];

    const mockClient = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return { data: { id: 'pol_1', folio: 7 }, error: null };
      },
      from: (table: string) => ({
        update: (payload: Record<string, unknown>) => {
          if (table === 'cfdi_documents') cfdiUpdates.push(payload);
          return {
            eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) })
          };
        }
      })
    } as unknown as Parameters<typeof persistAutoPolizaWithClient>[0]['client'];

    const pol = await persistAutoPolizaWithClient({
      client: mockClient,
      cfdiId: 'cfdi_1',
      cfdi: { companyId: 'comp_1', uuid: 'UUID-1', tipoComprobante: 'I', deductiblePct: 100 },
      polizaId: 'pol_1',
      polizaType: 'EGRESO',
      polizaConcept: 'Gasto prueba',
      accountingDate: '2026-02-15',
      year: 2026,
      period: 2,
      now: '2026-02-15T12:00:00Z',
      movementsToInsert: [
        {
          id: 'm1', poliza_id: 'pol_1', account_id: 'a1', account_code: '601-01-001',
          account_name: 'Gasto', referencia: '', concepto: 'Gasto', cargo: 100, abono: 0,
          cfdi_uuid: 'UUID-1', business_segment_id: null
        },
        {
          id: 'm2', poliza_id: 'pol_1', account_id: 'a2', account_code: '201-01-001',
          account_name: 'Prov', referencia: '', concepto: 'Prov', cargo: 0, abono: 100,
          cfdi_uuid: 'UUID-1', business_segment_id: null
        }
      ],
      persistedDeductiblePct: 50
    });

    expect(pol.folio).toBe(7);
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]?.args.p_deductible_pct).toBe(50);
    expect(cfdiUpdates).toHaveLength(0);
  });

  test('3. [AUD-AL-09] updatePoliza respeta conciliación post-RPC y en fallback limpia con company_id antes de DELETE', async () => {
    const sb = supabase as unknown as {
      rpc: (...args: unknown[]) => Promise<{ data: unknown; error: unknown }>;
      from: (table: string) => unknown;
    };

    const ops: Array<{ table: string; op: string; filters: Array<[string, string, unknown]> }> = [];
    let rpcUsed = true;

    const makeBuilder = (table: string, defaultData: unknown = []) => {
      const filters: Array<[string, string, unknown]> = [];
      let opName = 'select';
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          filters.push(['eq', col, val]);
          return builder;
        },
        in: (col: string, val: unknown) => {
          filters.push(['in', col, val]);
          return builder;
        },
        order: () => builder,
        range: async () => {
          if (table === 'accounts') {
            return {
              data: [
                { id: 'acc_1', code: '102-01-001', name: 'Bancos', type: 'ACTIVO', nature: 'DEUDORA', level: 3, is_affectable: true },
                { id: 'acc_2', code: '601-01-001', name: 'Gastos', type: 'GASTO', nature: 'DEUDORA', level: 3, is_affectable: true }
              ],
              error: null
            };
          }
          return { data: defaultData, error: null };
        },
        maybeSingle: async () => {
          ops.push({ table, op: opName, filters: [...filters] });
          if (table === 'polizas') {
            return {
              data: {
                company_id: 'comp_al09', ejercicio: 2026, periodo: 2,
                tipo: 'DIARIO', folio: 3, fecha: '2026-02-10', concepto: 'Prev', cfdi_uuid: null
              },
              error: null
            };
          }
          return { data: null, error: null };
        },
        update: () => {
          opName = 'update';
          return builder;
        },
        delete: () => {
          opName = 'delete';
          return builder;
        },
        insert: async () => {
          ops.push({ table, op: 'insert', filters: [...filters] });
          return { error: null };
        },
        then: (resolve: (v: { data: unknown; error: null }) => void) => {
          ops.push({ table, op: opName, filters: [...filters] });
          if (table === 'bank_statement_matches' && opName === 'select') {
            resolve({ data: [{ bank_line_id: 'bsl_1' }], error: null });
          } else if (table === 'accounts') {
            resolve({
              data: [
                { id: 'acc_1', code: '102-01-001', name: 'Bancos', type: 'ACTIVO', nature: 'DEUDORA', level: 3, is_affectable: true },
                { id: 'acc_2', code: '601-01-001', name: 'Gastos', type: 'GASTO', nature: 'DEUDORA', level: 3, is_affectable: true }
              ],
              error: null
            });
          } else {
            resolve({ data: defaultData, error: null });
          }
        }
      };
      return builder;
    };

    const rpcSpy = spyOn(sb, 'rpc').mockImplementation(async () => {
      if (rpcUsed) return { data: { folio: 3 }, error: null };
      return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
    });
    const fromSpy = spyOn(sb, 'from').mockImplementation((table: string) => {
      if (table === 'poliza_movements') {
        return makeBuilder(table, [{ id: 'mov_old_1', cfdi_uuid: null }]);
      }
      return makeBuilder(table, []);
    });
    restores.push(() => {
      rpcSpy.mockRestore();
      fromSpy.mockRestore();
    });

    // Caso A: RPC usado -> NO debe limpiar conciliaciones post-RPC
    rpcUsed = true;
    await supabasePolizas.updatePoliza('pol_al09', {
      tipo: 'DIARIO',
      fecha: '2026-02-10',
      concepto: 'Actualizada',
      movements: [
        { accountId: 'acc_1', cargo: 100, abono: 0 },
        { accountId: 'acc_2', cargo: 0, abono: 100 }
      ]
    });
    const postRpcClears = ops.filter(
      (o) => (o.table === 'bank_statement_matches' || o.table === 'bank_statement_lines') && (o.op === 'delete' || o.op === 'update')
    );
    expect(postRpcClears).toHaveLength(0);

    // Caso B: Fallback sin RPC -> limpia bank_statement_matches con company_id ANTES de DELETE poliza_movements
    ops.length = 0;
    rpcUsed = false;
    await supabasePolizas.updatePoliza('pol_al09', {
      tipo: 'DIARIO',
      fecha: '2026-02-10',
      concepto: 'Fallback',
      movements: [
        { accountId: 'acc_1', cargo: 100, abono: 0 },
        { accountId: 'acc_2', cargo: 0, abono: 100 }
      ]
    });

    const clearIdx = ops.findIndex((o) => o.table === 'bank_statement_matches' && o.op === 'delete');
    const delMovIdx = ops.findIndex((o) => o.table === 'poliza_movements' && o.op === 'delete');
    expect(clearIdx).toBeGreaterThan(-1);
    expect(delMovIdx).toBeGreaterThan(clearIdx);

    const bankMatchOps = ops.filter(
      (o) => (o.table === 'bank_statement_matches' || o.table === 'bank_statement_lines') && (o.op === 'delete' || o.op === 'update')
    );
    expect(bankMatchOps.length).toBeGreaterThan(0);
    for (const op of bankMatchOps) {
      expect(op.filters.some(([kind, col, val]) => kind === 'eq' && col === 'company_id' && val === 'comp_al09')).toBe(true);
    }
  });

  test('4. [AUD-AL-12] saveAnnualTaxInputs bloquea cuando periodo 12 o 13 está cerrado', async () => {
    const sb = supabase as unknown as { from: (table: string) => unknown };
    let lockedPeriod = 12;
    const upsertSpy = spyOn(sb, 'from').mockImplementation((table: string) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => {
                if (table === 'period_locks') {
                  return { data: { is_locked: true }, error: null };
                }
                return { data: null, error: null };
              }
            })
          })
        })
      }),
      upsert: async () => {
        throw new Error(`No debió ejecutar upsert con P${lockedPeriod} cerrado`);
      }
    }));
    restores.push(() => upsertSpy.mockRestore());

    await expect(
      supabaseAnnualTax.saveAnnualTaxInputs('comp_tax_1', {
        companyId: 'comp_tax_1',
        ejercicio: 2026,
        inpcCierreAnterior: 139.38,
        inpcCierreActual: 145.4,
        cucaInicial: 0,
        aportacionesCapital: 0,
        reduccionesCapital: 0,
        cufinInicial: 0,
        dividendosPagados: 0,
        ptuPagadaAnterior: 0,
        noDeduciblesManual: 0
      })
    ).rejects.toThrow(/cerrado|bloqueado/i);

    lockedPeriod = 13;
    let callCount = 0;
    upsertSpy.mockImplementation((table: string) => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => {
                if (table === 'period_locks') {
                  callCount += 1;
                  return { data: { is_locked: callCount === 2 }, error: null };
                }
                return { data: null, error: null };
              }
            })
          })
        })
      }),
      upsert: async () => {
        throw new Error('No debió ejecutar upsert con P13 cerrado');
      }
    }));

    await expect(
      supabaseAnnualTax.saveAnnualTaxInputs('comp_tax_1', {
        companyId: 'comp_tax_1',
        ejercicio: 2026,
        inpcCierreAnterior: 139.38,
        inpcCierreActual: 145.4,
        cucaInicial: 0,
        aportacionesCapital: 0,
        reduccionesCapital: 0,
        cufinInicial: 0,
        dividendosPagados: 0,
        ptuPagadaAnterior: 0,
        noDeduciblesManual: 0
      })
    ).rejects.toThrow(/cerrado|bloqueado/i);
  });

  test('5. [AUD-ME-09] autoMatchBankReconciliation concurrente con Promise.all solo cuenta líneas realmente reclamadas', async () => {
    let lineClaimedBy: string | null = null;
    const sb = supabase as unknown as { from: (table: string) => unknown };

    const getReconSpy = spyOn(supabaseBank, 'getBankReconciliation').mockResolvedValue({
      accountId: 'acc_bank_1',
      accountCode: '102-01-001',
      accountName: 'Bancos',
      ejercicio: 2026,
      periodo: 2,
      bankBalance: 1000,
      bookBalance: 1000,
      saldoBancoCierre: 1000,
      unmatchedBankCount: 1,
      unmatchedBookCount: 1,
      account: { id: 'acc_bank_1', companyId: 'comp_race', currency: 'MXN' },
      statementLines: [
        {
          id: 'bsl_race_1',
          companyId: 'comp_race',
          accountId: 'acc_bank_1',
          fecha: '2026-02-10',
          ejercicio: 2026,
          periodo: 2,
          referencia: 'REF-100',
          descripcion: 'Pago proveedor',
          cargoBanco: 0,
          abonoBanco: 500,
          matchedMovementId: null,
          isMatched: false
        }
      ],
      bookMovements: [
        {
          movementId: 'mov_race_1',
          polizaId: 'pol_race_1',
          polizaTipo: 'EGRESO',
          polizaFolio: 1,
          fecha: '2026-02-10',
          referencia: 'REF-100',
          concepto: 'Pago proveedor',
          cargoContable: 500,
          abonoContable: 0,
          isMatched: false
        }
      ]
    } as unknown as Awaited<ReturnType<typeof supabaseBank.getBankReconciliation>>);

    const companiesSpy = spyOn(supabaseCompaniesAndAccounts, 'getCompanies').mockResolvedValue([
      {
        id: 'comp_race',
        name: 'Race SA',
        rfc: 'RAC260101AA1',
        regimenFiscal: '601',
        codigoPostal: '06600',
        maskFormat: 'XXX-XX-XXX',
        currentYear: 2026,
        currentPeriod: 2,
        createdAt: '2026-01-01T00:00:00Z'
      }
    ]);

    const fromSpy = spyOn(sb, 'from').mockImplementation((table: string) => {
      const selBuilder: Record<string, unknown> = {
        eq: () => selBuilder,
        not: () => selBuilder,
        in: async () => ({
          data: table === 'polizas' ? [{ id: 'pol_race_1', ejercicio: 2026, periodo: 2 }] : [],
          error: null
        }),
        order: () => selBuilder,
        range: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
        then: (resolve: (v: { data: unknown[]; error: null }) => void) => resolve({ data: [], error: null })
      };
      return {
        select: () => selBuilder,
        update: (payload: { matched_movement_id?: string }) => ({
          eq: () => ({
            eq: () => ({
              is: () => ({
                select: async () => {
                  if (table === 'bank_statement_lines' && lineClaimedBy === null) {
                    lineClaimedBy = payload.matched_movement_id ?? 'claimed';
                    return { data: [{ id: 'bsl_race_1' }], error: null };
                  }
                  return { data: [], error: null };
                }
              })
            })
          })
        })
      };
    });

    restores.push(() => {
      getReconSpy.mockRestore();
      companiesSpy.mockRestore();
      fromSpy.mockRestore();
    });

    const [resA, resB] = await Promise.all([
      supabaseBank.autoMatchBankReconciliation('comp_race', 'acc_bank_1', 2026, 2),
      supabaseBank.autoMatchBankReconciliation('comp_race', 'acc_bank_1', 2026, 2)
    ]);

    expect(resA.matchedCount + resB.matchedCount).toBe(1);
    expect([resA.matchedCount, resB.matchedCount].sort()).toEqual([0, 1]);
  });

  test('6. [AUD-ME-01 & AUD-ME-02] DELETE /api/accounts/:id devuelve 409 real y batch-import rechaza AUXILIAR con 403', async () => {
    initDatabase();
    const suffix = Date.now().toString(36);
    const ownerId = `usr_owner_${suffix}`;
    const auxId = `usr_aux_${suffix}`;
    const comp = createCompanyRecord({
      name: `Empresa R30 ${suffix}`,
      rfc: 'R30260101AA1',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 2,
      userId: ownerId
    });
    const auxMem = inviteWorkspaceMemberRepo({
      workspaceId: ownerId,
      email: `aux_${suffix}@despacho.test`,
      role: 'AUXILIAR',
      invitedBy: ownerId
    });
    db.prepare("UPDATE workspace_members SET user_id = ?, status = 'ACTIVO' WHERE id = ?").run(auxId, auxMem.id);

    const accId = `acc_r30_${suffix}`;
    db.prepare(
      "INSERT INTO accounts (id, company_id, code, name, type, nature, level, sat_group_code, is_affectable, initial_balance) VALUES (?, ?, '102-09-001', 'Banco R30', 'ACTIVO', 'DEUDORA', 3, '102.01', 1, 0)"
    ).run(accId, comp.id);

    // Forzar condición de error PERIOD_LOCKED (409) en deleteAccountRecord mediante periodo cerrado + movimiento
    const polId = `pol_r30_${suffix}`;
    db.prepare(
      "INSERT INTO polizas (id, company_id, tipo, folio, fecha, ejercicio, periodo, concepto, created_at) VALUES (?, ?, 'DIARIO', 1, '2026-02-15', 2026, 2, 'Mov', ?)"
    ).run(polId, comp.id, new Date().toISOString());
    db.prepare(
      "INSERT INTO poliza_movements (id, poliza_id, account_id, account_code, account_name, cargo, abono) VALUES (?, ?, ?, '102-09-001', 'Banco R30', 100, 0)"
    ).run(`mov_r30_${suffix}`, polId, accId);
    setPeriodLock(comp.id, 2026, 2, true);

    const app = new Hono().basePath('/api');
    app.route('/', accountsRoutes);

    // AUD-ME-02: AUXILIAR rechazado con 403 en batch-import
    const auxImportRes = await app.request('/api/accounts/batch-import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': auxId },
      body: JSON.stringify({
        companyId: comp.id,
        rows: [{ code: '102-09-002', name: 'Caja Aux', type: 'ACTIVO', nature: 'DEUDORA' }]
      })
    });
    expect(auxImportRes.status).toBe(403);

    // OWNER sí puede importar
    const ownerImportRes = await app.request('/api/accounts/batch-import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': ownerId },
      body: JSON.stringify({
        companyId: comp.id,
        rows: [{ code: '102-09-002', name: 'Caja Owner', type: 'ACTIVO', nature: 'DEUDORA' }]
      })
    });
    expect(ownerImportRes.status).toBe(201);

    // AUD-ME-01: DELETE /api/accounts/:id cuando deleteAccountRecord lanza AccountingInvariantError(PERIOD_LOCKED) responde 409 entero
    const fakeAccId = `acc_lock_${suffix}`;
    db.prepare(
      "INSERT INTO accounts (id, company_id, code, name, type, nature, level, sat_group_code, is_affectable, initial_balance) VALUES (?, ?, '102-09-003', 'Banco Lock', 'ACTIVO', 'DEUDORA', 3, '102.01', 1, 0)"
    ).run(fakeAccId, comp.id);
    // Simular trigger SQLite lanzando PERIOD_LOCKED si el repo lanza AccountingInvariantError
    const dbMod = await import('../src/server/db');
    const delSpy = spyOn(dbMod, 'deleteAccountRecord').mockImplementation(() => {
      throw new AccountingInvariantError('PERIOD_LOCKED', 'El periodo 2/2026 está cerrado.');
    });
    restores.push(() => delSpy.mockRestore());

    const del409Res = await app.request(`/api/accounts/${fakeAccId}`, {
      method: 'DELETE',
      headers: { 'X-User-Id': ownerId }
    });
    expect(del409Res.status).toBe(409);
    const del409Body = (await del409Res.json()) as { error: string };
    expect(del409Body.error).toContain('cerrado');
  });

  test('7. [AUD-ME-09 & Compuertas] useSubmitLock en Ajustes/Pólizas, <= 350 líneas y 0 : any en UI', () => {
    const ajustesSrc = readAjustesComponent('src/views/ajustes/useAjustesState.ts');
    expect(ajustesSrc).toContain("from '../../hooks/useSubmitLock'");
    expect(ajustesSrc).toContain('deleteCompanyLock');
    expect(ajustesSrc).toContain('periodLockSubmitLock');

    const polizasMutSrc = readPolizaComponent('src/views/polizas/usePolizasMutations.ts');
    expect(polizasMutSrc).toContain("from '../../hooks/useSubmitLock'");
    expect(polizasMutSrc).toContain('deletePolizaLock');

    const ownedSrc = [
      'src/lib/supabase/supabase-cfdi-poliza-persist.ts',
      'src/lib/supabase/supabase-polizas.ts',
      'src/lib/supabase/supabase-polizas-mappers.ts',
      'src/lib/supabase/supabase-annual-tax.ts',
      'src/lib/supabase/supabase-bank.ts',
      'src/server/routes/accounts.routes.ts',
      'src/views/ajustes/useAjustesState.ts',
      'src/views/polizas/usePolizasMutations.ts'
    ];
    for (const rel of ownedSrc) {
      const content = readText(rel);
      const lines = content.split('\n').length;
      expect(lines).toBeLessThanOrEqual(350);
      if (rel.startsWith('src/views/')) {
        expect(content).not.toMatch(/:\s*any\b/);
      }
    }
  });
});
