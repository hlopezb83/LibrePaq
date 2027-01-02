import { comprobarFuentes } from './componentes-codigo';
import { inactiveRegistry } from './padron-fixture';
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { SAMPLE_ACCOUNT } from './fiscal-bancos-datos';

if (!process.env.VITE_SUPABASE_URL) {
  process.env.VITE_SUPABASE_URL = 'https://ci-mock.supabase.co';
}
if (!process.env.VITE_SUPABASE_ANON_KEY) {
  process.env.VITE_SUPABASE_ANON_KEY = 'ci-mock-anon-key-for-unit-tests-only';
}

const { getRequiredSupabase } = await import('../src/lib/supabase');
const supabase = getRequiredSupabase();
const { supabaseAccountLedger } = await import('../src/lib/supabase/supabase-account-ledger');
const { supabaseAdminApi } = await import('../src/lib/supabase/supabase-admin');
const { supabaseBank } = await import('../src/lib/supabase/supabase-bank');
const { supabaseCompaniesAndAccounts } = await import('../src/lib/supabase/supabase-companies-accounts');
const { supabaseCfdi } = await import('../src/lib/supabase/supabase-cfdi');
const { runBatchAutoPolizaWithClient } = await import('../src/lib/supabase/supabase-cfdi-poliza-batch');
const { supabaseFiscalWorkpaper } = await import('../src/lib/supabase/supabase-fiscal-workpaper');
const { getPeriodLocksByYear } = await import('../src/lib/supabase/supabase-period-locks-batch');
const { supabasePolizas } = await import('../src/lib/supabase/supabase-polizas');
const { supabaseReportsAndDashboard } = await import('../src/lib/supabase/supabase-reports-dashboard');
const { getSatXml } = await import('../src/lib/supabase/supabase-sat-xml');

interface QueryOp {
  table: string;
  selectCols?: string;
  filters: Array<{ kind: string; args: unknown[] }>;
}

function makeQueryMock(
  table: string,
  ops: QueryOp[],
  resolver: (table: string, op: QueryOp) => { data: unknown; error: unknown; count?: number }
) {
  const op: QueryOp = { table, filters: [] };
  const finish = () => {
    ops.push(op);
    return resolver(table, op);
  };
  const filter = (kind: string) => (...args: unknown[]) => {
    op.filters.push({ kind, args });
    return builder;
  };
  const single = async () => {
    const res = finish();
    const row = Array.isArray(res.data) ? (res.data[0] ?? null) : res.data;
    return { data: row, error: res.error };
  };
  const builder: Record<string, unknown> = {
    select: (cols?: string, _opts?: unknown) => {
      op.selectCols = cols;
      return builder;
    },
    eq: filter('eq'),
    neq: filter('neq'),
    lte: filter('lte'),
    gte: filter('gte'),
    in: filter('in'),
    or: filter('or'),
    is: filter('is'),
    order: () => builder,
    limit: () => builder,
    range: async () => finish(),
    maybeSingle: single,
    single,
    insert: () => builder,
    update: () => builder,
    delete: () => builder,
    upsert: () => builder,
    then: (resolve: (v: { data: unknown; error: unknown; count?: number }) => unknown) =>
      Promise.resolve(finish()).then(resolve)
  };
  return builder;
}

const SAMPLE_COMPANY_ROW = {
  id: 'comp_perf',
  name: 'Empresa Perf SA de CV',
  rfc: 'EPE210101AA1',
  regimen_fiscal: '601',
  codigo_postal: '64000',
  mask_format: 'XXX-XX-XXX',
  current_year: 2026,
  current_period: 3,
  created_at: '2026-01-01T00:00:00Z'
};

const SAMPLE_ACCOUNTS_ROWS = [
  {
    id: 'comp_perf_102-01-001',
    company_id: 'comp_perf',
    code: '102-01-001',
    name: 'Bancos Nacionales',
    parent_code: null,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 1,
    is_affectable: true,
    sat_group_code: '102.01',
    currency: 'MXN',
    initial_balance: 1000
  },
  {
    id: 'comp_perf_401-01-001',
    company_id: 'comp_perf',
    code: '401-01-001',
    name: 'Ventas Gravadas',
    parent_code: null,
    type: 'INGRESOS',
    nature: 'ACREEDORA',
    level: 1,
    is_affectable: true,
    sat_group_code: '401.01',
    currency: 'MXN',
    initial_balance: 0
  },
  {
    id: 'comp_perf_601-01-001',
    company_id: 'comp_perf',
    code: '601-01-001',
    name: 'Gastos Generales',
    parent_code: null,
    type: 'GASTOS',
    nature: 'DEUDORA',
    level: 1,
    is_affectable: true,
    sat_group_code: '601.01',
    currency: 'MXN',
    initial_balance: 0
  },
  {
    id: 'comp_perf_113-02-001',
    company_id: 'comp_perf',
    code: '113-02-001',
    name: 'ISR Retenido a Favor',
    parent_code: null,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 1,
    is_affectable: true,
    sat_group_code: '113.02',
    currency: 'MXN',
    initial_balance: 0
  }
];

function spyOnSampleTables(
  ops: QueryOp[],
  company: typeof SAMPLE_COMPANY_ROW | Array<typeof SAMPLE_COMPANY_ROW> = SAMPLE_COMPANY_ROW
) {
  return spyOn(supabase, 'from').mockImplementation((t: string) =>
    makeQueryMock(t, ops, table => {
      if (table === 'companies') return { data: company, error: null };
      if (table === 'accounts') return { data: SAMPLE_ACCOUNTS_ROWS, error: null };
      return { data: [], error: null };
    }) as never
  );
}

describe('Ola 2 Perf: SQL Aggregation RPCs & N+1 / Full-History Elimination', () => {
  const origUrl = process.env.VITE_SUPABASE_URL;
  let spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    process.env.VITE_SUPABASE_URL = 'https://ci-mock.supabase.co';
  });

  afterEach(() => {
    for (const s of spies) s.mockRestore();
    spies = [];
    if (origUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = origUrl;
  });

  test('1. Migration SQL defines 3 SEC-DEFINER CLIENTE_LECTURA RPCs with strict REVOKE/GRANT', () => {
    const sqlPath = path.join(process.cwd(), 'supabase/migrations/20261224000001_ola2_summary_and_batch_rpcs.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_company_movement_summary_rpc');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_company_monthly_trend_rpc');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.get_period_locks_by_year_rpc');
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain("SET search_path TO 'public'");
    expect(sql).toContain("has_company_role(p_company_id, 'CLIENTE_LECTURA')");
    expect(sql).toContain('GROUP BY pm.account_id, p.ejercicio, p.periodo, p.origin');
    expect(sql).toContain("IN ('INGRESOS', 'COSTOS', 'GASTOS')");
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.get_company_movement_summary_rpc(TEXT, INTEGER) FROM PUBLIC, anon');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.get_company_movement_summary_rpc(TEXT, INTEGER) TO authenticated, service_role');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.get_company_monthly_trend_rpc(TEXT, INTEGER) FROM PUBLIC, anon');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.get_company_monthly_trend_rpc(TEXT, INTEGER) TO authenticated, service_role');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.get_period_locks_by_year_rpc(TEXT, INTEGER) FROM PUBLIC, anon');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.get_period_locks_by_year_rpc(TEXT, INTEGER) TO authenticated, service_role');
  });

  test('2. getPeriodLocksByYear uses get_period_locks_by_year_rpc and falls back to filtered year query', async () => {
    expect(supabase).not.toBeNull();
    const ops: QueryOp[] = [];
    const rpcSpy = spyOn(supabase, 'rpc').mockResolvedValueOnce({
      data: [{ company_id: 'comp_perf', ejercicio: 2026, periodo: 2, is_locked: true, locked_at: '2026-03-01T00:00:00Z', notes: 'Cerrado' }],
      error: null
    } as never);
    const fromSpy = spyOn(supabase, 'from').mockImplementation((t: string) =>
      makeQueryMock(t, ops, () => ({ data: [{ company_id: 'comp_perf', ejercicio: 2026, periodo: 1, is_locked: false, locked_at: null, notes: '' }], error: null })) as never
    );
    spies.push(rpcSpy, fromSpy);

    const resRpc = await getPeriodLocksByYear('comp_perf', 2026);
    expect(rpcSpy).toHaveBeenCalledWith('get_period_locks_by_year_rpc', { p_company_id: 'comp_perf', p_ejercicio: 2026 });
    expect(resRpc).toEqual([{ companyId: 'comp_perf', ejercicio: 2026, periodo: 2, isLocked: true, lockedAt: '2026-03-01T00:00:00Z', notes: 'Cerrado' }]);
    expect(ops).toHaveLength(0);

    rpcSpy.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } as never);
    const resFallback = await getPeriodLocksByYear('comp_perf', 2026);
    expect(resFallback).toHaveLength(1);
    const lockOp = ops.find((o) => o.table === 'period_locks');
    expect(lockOp?.filters.some((f) => f.kind === 'eq' && f.args[0] === 'ejercicio' && f.args[1] === 2026)).toBe(true);
  });

  test('3. getReports & getDashboard use SQL aggregation RPCs and scoped getCfdis', async () => {
    const ops: QueryOp[] = [];
    const rpcCalls: Array<{ fn: string; params: unknown }> = [];
    const rpcSpy = spyOn(supabase, 'rpc').mockImplementation((async (fn: string, params: unknown) => {
      rpcCalls.push({ fn, params });
      if (fn === 'bank_registry') return { data: inactiveRegistry, error: null };
      if (fn === 'get_company_movement_summary_rpc') {
        return {
          data: [
            { account_id: 'comp_perf_102-01-001', ejercicio: 2026, periodo: 3, origin: 'MANUAL', cargo: 500, abono: 0 },
            { account_id: 'comp_perf_401-01-001', ejercicio: 2026, periodo: 3, origin: 'MANUAL', cargo: 0, abono: 500 }
          ],
          error: null
        };
      }
      if (fn === 'get_company_monthly_trend_rpc') {
        return {
          data: [
            { periodo: 1, account_type: 'INGRESOS', account_code: '401-01-001', sat_group_code: '401.01', cargo: 0, abono: 1000 },
            { periodo: 3, account_type: 'INGRESOS', account_code: '401-01-001', sat_group_code: '401.01', cargo: 0, abono: 500 }
          ],
          error: null
        };
      }
      return { data: [], error: null };
    }) as never);
    const fromSpy = spyOnSampleTables(ops);
    const wpSpy = spyOn(supabaseFiscalWorkpaper, 'getFiscalWorkpaper').mockResolvedValue(null as never);
    spies.push(rpcSpy, fromSpy, wpSpy);

    const dash = await supabaseReportsAndDashboard.getDashboard('comp_perf', 2026, 3);
    expect(dash.kpis.ingresosPeriodo).toBe(500);
    expect(dash.monthlyTrend.find((m) => m.periodo === 1)?.ingresos).toBe(1000);
    expect(dash.monthlyTrend.find((m) => m.periodo === 3)?.ingresos).toBe(500);
    expect(rpcCalls.some((c) => c.fn === 'get_company_movement_summary_rpc')).toBe(true);
    expect(rpcCalls.some((c) => c.fn === 'get_company_monthly_trend_rpc')).toBe(true);
    // Neither getReports nor getDashboard queried raw poliza_movements when RPC succeeded
    expect(ops.filter((o) => o.table === 'poliza_movements')).toHaveLength(0);
    // Dashboard scoped cfdi_documents query to period & excluded xml_raw
    const cfdiOp = ops.find((o) => o.table === 'cfdi_documents');
    expect(cfdiOp?.filters.some((f) => f.kind === 'or')).toBe(true);
    expect(cfdiOp?.selectCols).not.toContain('xml_raw');
  });

  test('4. getAccountLedger runs single movement summary RPC + single accounts fetch across multi-period range', async () => {
    const ops: QueryOp[] = [];
    const summaryCalls: unknown[] = [];
    const rpcSpy = spyOn(supabase, 'rpc').mockImplementation((async (fn: string, params: unknown) => {
      if (fn === 'get_company_movement_summary_rpc') {
        summaryCalls.push(params);
        return {
          data: [
            { account_id: 'comp_perf_102-01-001', ejercicio: 2026, periodo: 1, origin: 'MANUAL', cargo: 200, abono: 0 },
            { account_id: 'comp_perf_102-01-001', ejercicio: 2026, periodo: 2, origin: 'MANUAL', cargo: 300, abono: 50 }
          ],
          error: null
        };
      }
      return { data: [], error: null };
    }) as never);
    const authSpy = spyOn(supabase.auth, 'getUser').mockResolvedValue({
      data: { user: { id: 'u1', email: 'test@librepaq.mx' } },
      error: null
    } as never);
    const fromSpy = spyOnSampleTables(ops, [SAMPLE_COMPANY_ROW]);
    spies.push(rpcSpy, authSpy, fromSpy);

    const ledger = await supabaseAccountLedger.getAccountLedger('comp_perf', 'comp_perf_102-01-001', 2026, 1, 2);
    expect(ledger).not.toBeNull();
    expect(ledger?.initialBalance).toBe(1000);
    expect(ledger?.finalBalance).toBe(1450);
    expect(summaryCalls).toHaveLength(1);
    expect(ops.filter((o) => o.table === 'accounts')).toHaveLength(1);
  });

  test('5. getFiscalWorkpaper performs single-pass prefetch (no 11x getAccounts or 12x getPolizas loop)', async () => {
    const ops: QueryOp[] = [];
    const summaryCalls: unknown[] = [];
    const rpcSpy = spyOn(supabase, 'rpc').mockImplementation((async (fn: string, params: unknown) => {
      if (fn === 'get_company_movement_summary_rpc') {
        summaryCalls.push(params);
        return {
          data: [
            { account_id: 'comp_perf_401-01-001', ejercicio: 2026, periodo: 1, origin: 'MANUAL', cargo: 0, abono: 10000 },
            { account_id: 'comp_perf_401-01-001', ejercicio: 2026, periodo: 6, origin: 'MANUAL', cargo: 0, abono: 20000 }
          ],
          error: null
        };
      }
      return { data: [], error: null };
    }) as never);
    const authSpy = spyOn(supabase.auth, 'getUser').mockResolvedValue({
      data: { user: { id: 'u1', email: 'test@librepaq.mx' } },
      error: null
    } as never);
    const fromSpy = spyOnSampleTables(ops, [SAMPLE_COMPANY_ROW]);
    spies.push(rpcSpy, authSpy, fromSpy);

    const wp = await supabaseFiscalWorkpaper.getFiscalWorkpaper('comp_perf', 2026, 6);
    expect(wp.periodo).toBe(6);
    expect(summaryCalls).toHaveLength(1);
    expect(ops.filter((o) => o.table === 'accounts')).toHaveLength(1);
    expect(ops.filter((o) => o.table === 'polizas').length).toBeLessThanOrEqual(2);
    expect(ops.filter((o) => o.table === 'cfdi_documents')).toHaveLength(1);
    expect(ops.filter((o) => o.table === 'poliza_movements')).toHaveLength(1);
  });

  test('6. getCfdis(companyId, opts) scopes by year/month, skips xml_raw when includeXml=false, and respects CDMX/fechaPago', async () => {
    const ops: QueryOp[] = [];
    const fromSpy = spyOn(supabase, 'from').mockImplementation((t: string) =>
      makeQueryMock(t, ops, (table) => {
        if (table === 'cfdi_documents') {
          return {
            data: [
              { id: 'c_mar', company_id: 'comp_perf', uuid: 'U-MAR', fecha: '2026-04-01T02:00:00Z', fecha_pago: null, tipo_comprobante: 'I', direction: 'EMITIDO', total: 100 },
              { id: 'c_apr', company_id: 'comp_perf', uuid: 'U-APR', fecha: '2026-04-01T12:00:00Z', fecha_pago: null, tipo_comprobante: 'I', direction: 'EMITIDO', total: 200 },
              { id: 'c_rep', company_id: 'comp_perf', uuid: 'U-REP', fecha: '2026-02-20T12:00:00Z', fecha_pago: '2026-03-05', tipo_comprobante: 'P', direction: 'RECIBIDO', total: 300 },
              { id: 'c_nom', company_id: 'comp_perf', uuid: 'U-NOM', fecha: '2026-03-15T12:00:00Z', fecha_pago: '2026-03-15', tipo_comprobante: 'N', direction: 'EMITIDO', total: 400 }
            ],
            error: null
          };
        }
        return { data: [], error: null };
      }) as never
    );
    spies.push(fromSpy);

    const march = await supabaseCfdi.getCfdis('comp_perf', { ejercicio: 2026, periodo: 3, includeXml: false });
    expect(march.map((c) => c.id)).toEqual(['c_mar', 'c_rep', 'c_nom']);
    const cfdiQueries = ops.filter((o) => o.table === 'cfdi_documents');
    expect(cfdiQueries).toHaveLength(1); // No secondary xml_raw hydration query!
    expect(cfdiQueries[0]?.filters.some((f) => f.kind === 'or')).toBe(true);
  });

  test('7. getBankReconciliation & addBankStatementLines scope polizas and dedup queries to cutoff/periods', async () => {
    const ops: QueryOp[] = [];
    const getPolSpy = spyOn(supabasePolizas, 'getPolizas');
    const rpcSpy = spyOn(supabase, 'rpc').mockImplementation((async (fn: string) => ({
      data: fn === 'bank_registry' ? inactiveRegistry : [], error: null
    })) as never);
    const fromSpy = spyOnSampleTables(ops);
    spies.push(getPolSpy, rpcSpy, fromSpy);

    await supabaseBank.getBankReconciliation('comp_perf', 'comp_perf_102-01-001', 2026, 3);
    expect(getPolSpy).not.toHaveBeenCalled();
    const polQuery = ops.find((o) => o.table === 'polizas');
    expect(polQuery?.filters.some((f) => f.kind === 'lte' && f.args[0] === 'ejercicio' && f.args[1] === 2026)).toBe(true);
    expect(polQuery?.filters.some((f) => f.kind === 'or')).toBe(true);

    ops.length = 0;
    await supabaseBank.addBankStatementLines({
      companyId: 'comp_perf',
      accountId: 'comp_perf_102-01-001',
      lines: [{ fecha: '2026-03-10', referencia: 'R1', descripcion: 'Deposito', cargoBanco: 0, abonoBanco: 100 }]
    });
    const bankDedupQuery = ops.find((o) => o.table === 'bank_statement_lines' && o.selectCols?.includes('cargo_banco'));
    expect(bankDedupQuery?.filters.some((f) => f.kind === 'or' && String(f.args[0]).includes('ejercicio.eq.2026,periodo.eq.3'))).toBe(true);
  });

  test('el lector bancario conserva repartos USD vigentes y distingue aplicaciones anteriores', async () => {
    const company = SAMPLE_ACCOUNT.companyId;
    const account = { ...SAMPLE_ACCOUNT, currency: 'USD' as const };
    const accounts = spyOn(supabaseCompaniesAndAccounts, 'getAccounts').mockResolvedValue([account]);
    const row = { company_id: company, account_id: account.id, fecha: '2026-03-10', ejercicio: 2026, periodo: 3,
      cargo_banco: 191.80, abono_banco: 0 };
    const links = { company_id: company, matched_amount: '179.80' };
    const rows: Record<string, unknown[]> = {
      bank_statement_lines: [
        { ...row, id: 'usd-unico', referencia: 'Ref1' },
        { ...row, id: 'usd-completo', referencia: 'Ref2' },
        { ...row, id: 'individual', referencia: 'Ref3', matched_movement_id: 'anclaje' },
      ],
      bank_statement_matches: [
        { ...links, bank_line_id: 'usd-unico', movement_id: 'libro1', usd_distribution_id: 'reparto1' },
        { ...links, bank_line_id: 'usd-completo', movement_id: 'libro2', usd_distribution_id: 'reparto2' },
        { ...links, bank_line_id: 'usd-completo', movement_id: 'libro3', usd_distribution_id: 'reparto2', matched_amount: '12.00' },
        { ...links, bank_line_id: 'individual', movement_id: 'anclaje' },
        { ...links, bank_line_id: 'usd-unico', movement_id: 'grupo-obsoleto' },
      ],
    };
    const from = spyOn(supabase, 'from').mockImplementation(((table: string) =>
      makeQueryMock(table, [], () => ({ data: rows[table] ?? [], error: null }))) as never);
    spies.push(accounts, from);

    const data = await supabaseBank.getBankReconciliation(company, account.id, 2026, 3);
    const applied = Object.fromEntries(data.statementLines.map(line => [line.id, line.usdApplied]));
    expect(applied).toEqual({ 'usd-unico': 179.80, 'usd-completo': 191.80, individual: undefined });
    expect(data.summary).toMatchObject({ movimientosConciliados: 2, movimientosPendientesBanco: 1 });
  });

  test('8. getSatXml skips redundant enrichPolizaBankFields poliza_movements query', async () => {
    const ops: QueryOp[] = [];
    const rpcSpy = spyOn(supabase, 'rpc').mockImplementation((async (fn: string) => ({
      data: fn === 'bank_registry' ? inactiveRegistry : [], error: null
    })) as never);
    const getPolSpy = spyOn(supabasePolizas, 'getPolizas').mockResolvedValue([]);
    const fromSpy = spyOnSampleTables(ops);
    spies.push(rpcSpy, getPolSpy, fromSpy);

    await getSatXml('comp_perf', 'polizas', 2026, 3);
    expect(ops.filter((o) => o.table === 'poliza_movements')).toHaveLength(0);
  });

  test('9. updatePoliza & deletePoliza skip pre-RPC snapshots when !isCiMockSupabaseMode()', async () => {
    process.env.VITE_SUPABASE_URL = 'https://prod-project.supabase.co';
    const ops: QueryOp[] = [];
    const rpcSpy = spyOn(supabase, 'rpc').mockImplementation((async (fn: string) => {
      if (fn === 'upsert_poliza_atomic') return { data: { folio: 7, reviewStatus: 'APROBADA' }, error: null };
      if (fn === 'delete_poliza_atomic') return { data: { deleted: true }, error: null };
      return { data: null, error: null };
    }) as never);
    const fromSpy = spyOn(supabase, 'from').mockImplementation((t: string) =>
      makeQueryMock(t, ops, (table) => {
        if (table === 'polizas') {
          return {
            data: { company_id: 'comp_perf', ejercicio: 2026, periodo: 3, tipo: 'DIARIO', folio: 7, fecha: '2026-03-10', concepto: 'Prev', cfdi_uuid: null },
            error: null
          };
        }
        if (table === 'accounts') return { data: SAMPLE_ACCOUNTS_ROWS, error: null };
        return { data: [], error: null };
      }) as never
    );
    spies.push(rpcSpy, fromSpy);

    await supabasePolizas.updatePoliza('pol_cloud_1', {
      tipo: 'DIARIO',
      fecha: '2026-03-10',
      concepto: 'Cloud Update',
      movements: [
        { accountId: 'comp_perf_102-01-001', cargo: 100, abono: 0 },
        { accountId: 'comp_perf_401-01-001', cargo: 0, abono: 100 }
      ]
    });
    expect(ops.filter((o) => o.table === 'poliza_movements')).toHaveLength(0);
    expect(ops.filter((o) => o.table === 'poliza_cfdis')).toHaveLength(0);
    expect(ops.filter((o) => o.table === 'bank_statement_matches')).toHaveLength(0);

    ops.length = 0;
    await supabasePolizas.deletePoliza('pol_cloud_1');
    expect(ops.filter((o) => o.table === 'fixed_assets')).toHaveLength(0);
    expect(ops.filter((o) => o.table === 'fixed_asset_depreciation_entries')).toHaveLength(0);
  });

  test('10. batchAutoPolizaFromCfdis passes prefetched CFDIs, 69B, and related overrides without N+1 queries', async () => {
    const ops: QueryOp[] = [];
    const fakeClient = {
      from: (table: string) =>
        makeQueryMock(table, ops, (t) => {
          if (t === 'cfdi_documents') {
            return {
              data: [
                {
                  id: 'c1', company_id: 'comp_perf', uuid: 'UUID-1', fecha: '2026-03-10', tipo_comprobante: 'I',
                  direction: 'EMITIDO', emisor_rfc: 'EPE210101AA1', receptor_rfc: 'CLI010101AA1',
                  concepto_principal: 'Venta 1', clave_prod_serv: '01010101', moneda: 'MXN', tipo_cambio: 1,
                  subtotal: 100, descuento: 0, iva_trasladado: 16, isr_retenido: 0, iva_retenido: 0, total: 116,
                  metodo_pago: 'PUE', forma_pago: '03', uso_cfdi: 'G03', status_sat: 'VIGENTE', poliza_id: null
                },
                {
                  id: 'c2', company_id: 'comp_perf', uuid: 'UUID-2', fecha: '2026-03-11', tipo_comprobante: 'I',
                  direction: 'EMITIDO', emisor_rfc: 'EPE210101AA1', receptor_rfc: 'CLI010101BB1',
                  concepto_principal: 'Venta 2', clave_prod_serv: '01010101', moneda: 'MXN', tipo_cambio: 1,
                  subtotal: 200, descuento: 0, iva_trasladado: 32, isr_retenido: 0, iva_retenido: 0, total: 232,
                  metodo_pago: 'PUE', forma_pago: '03', uso_cfdi: 'G03', status_sat: 'VIGENTE', poliza_id: null
                }
              ],
              error: null
            };
          }
          if (t === 'accounts') {
            return {
              data: [
                ...SAMPLE_ACCOUNTS_ROWS,
                { id: 'comp_perf_105-01-001', company_id: 'comp_perf', code: '105-01-001', name: 'Clientes', type: 'ACTIVO', nature: 'DEUDORA', level: 1, is_affectable: true, sat_group_code: '105.01', currency: 'MXN', initial_balance: 0 },
                { id: 'comp_perf_208-01-001', company_id: 'comp_perf', code: '208-01-001', name: 'IVA Trasladado Cobrado', type: 'PASIVO', nature: 'ACREEDORA', level: 1, is_affectable: true, sat_group_code: '208.01', currency: 'MXN', initial_balance: 0 },
                { id: 'comp_perf_209-01-001', company_id: 'comp_perf', code: '209-01-001', name: 'IVA Trasladado No Cobrado', type: 'PASIVO', nature: 'ACREEDORA', level: 1, is_affectable: true, sat_group_code: '209.01', currency: 'MXN', initial_balance: 0 }
              ],
              error: null
            };
          }
          return { data: [], error: null };
        }),
      rpc: async (fn: string) => ({ data: fn === 'bank_registry' ? inactiveRegistry : { folio: 1 }, error: null })
    } as unknown as NonNullable<typeof supabase>;

    await runBatchAutoPolizaWithClient(fakeClient, ['c1', 'c2'], { groupingMode: 'PER_CFDI' });
    // Only 1 batched cfdi_documents select (via .in('id', ...)), zero per-CFDI single() refetches
    const cfdiReads = ops.filter((o) => o.table === 'cfdi_documents' && o.filters.some((f) => f.kind === 'in' && f.args[0] === 'id'));
    const cfdiSingleRefetches = ops.filter((o) => o.table === 'cfdi_documents' && o.filters.some((f) => f.kind === 'eq' && f.args[0] === 'id'));
    expect(cfdiReads).toHaveLength(1);
    expect(cfdiSingleRefetches).toHaveLength(0);
  });

  test('11. getAdminCompanies uses admin_list_companies_paginated RPC for batched company counts', async () => {
    const ops: QueryOp[] = [];
    const rpcSpy = spyOn(supabase, 'rpc').mockImplementation((async (fn: string) => {
      if (fn === 'admin_list_companies_paginated') {
        return {
          data: {
            items: [{ id: 'comp_perf', polizasCount: 42, cfdisCount: 15 }],
            totalPages: 1
          },
          error: null
        };
      }
      return { data: null, error: null };
    }) as never);
    const fromSpy = spyOn(supabase, 'from').mockImplementation((t: string) =>
      makeQueryMock(t, ops, (table) => {
        if (table === 'companies') return { data: [SAMPLE_COMPANY_ROW], error: null };
        if (table === 'user_profiles') {
          return { data: [{ id: 'u1', email: 'hlopezb@gmail.com', platform_role: 'SUPERADMIN', is_superadmin: true }], error: null };
        }
        return { data: [], error: null };
      }) as never
    );
    const authSpy = spyOn(supabase.auth, 'getUser').mockResolvedValue({
      data: { user: { id: 'u1', email: 'hlopezb@gmail.com' } },
      error: null
    } as never);
    spies.push(rpcSpy, fromSpy, authSpy);

    const companies = await supabaseAdminApi.getAdminCompanies();
    expect(companies[0]?.polizasCount).toBe(42);
    expect(companies[0]?.cfdisCount).toBe(15);
    expect(ops.filter((o) => o.table === 'polizas')).toHaveLength(0);
    expect(ops.filter((o) => o.table === 'cfdi_documents')).toHaveLength(0);
  });

  test('12. All Ola 2 Perf src/ files remain <= 350 lines and contain zero : any', () => {
    const ownedSrcFiles = [
      'src/lib/supabase/supabase-period-locks-batch.ts',
      'src/lib/supabase/supabase-reports-dashboard.ts',
      'src/lib/supabase/supabase-account-ledger.ts',
      'src/lib/supabase/supabase-fiscal-workpaper.ts',
      'src/lib/supabase/supabase-fiscal-workpaper-helpers.ts',
      'src/lib/supabase/supabase-cfdi.ts',
      'src/lib/supabase/supabase-bank.ts',
      'src/lib/supabase/supabase-bank-helpers.ts',
      'src/lib/supabase/supabase-sat-xml.ts',
      'src/lib/supabase/supabase-polizas.ts',
      'src/lib/supabase/supabase-cfdi-poliza-batch.ts',
      'src/lib/supabase/supabase-cfdi-poliza.ts',
      'src/lib/supabase/supabase-admin.ts'
    ];
    comprobarFuentes(ownedSrcFiles, rel => fs.readFileSync(path.join(process.cwd(), rel), 'utf8'));
  });
});
