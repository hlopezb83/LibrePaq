import { readReportComponent } from './reportes-codigo';
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  hydrateSueldos605ManualInputs,
  persistSueldos605ManualInputs
} from '../src/lib/regime-605-mode';
import { setGuestDemoMode } from '../src/lib/sandbox/guest-demo-mode';
import { supabase } from '../src/lib/supabase';
import { supabaseAnnualTax } from '../src/lib/supabase/supabase-annual-tax';
import { clearCompanyChildTables } from '../src/lib/supabase/supabase-backup-mappers';
import { supabaseBackupRestore } from '../src/lib/supabase/supabase-backup-restore';
import { supabaseClosingAndVerification } from '../src/lib/supabase/supabase-closing-verification';
import { supabaseCompaniesAndAccounts } from '../src/lib/supabase/supabase-companies-accounts';
import { deleteCompanyFallbackInSupabase } from '../src/lib/supabase/supabase-accounts-helpers';
import { supabaseFielAndSoap, clearFielStatusCache } from '../src/lib/supabase/supabase-fiel-soap';
import { supabaseFiscalAndAssets } from '../src/lib/supabase/supabase-fiscal-assets';
import { executeSupabaseFixedAssetBaja } from '../src/lib/supabase/supabase-fiscal-assets-dep';
import { supabaseInventory } from '../src/lib/supabase/supabase-inventory';
import { supabasePolizas } from '../src/lib/supabase/supabase-polizas';
import { supabaseReportsAndDashboard } from '../src/lib/supabase/supabase-reports-dashboard';
import { supabaseSoapDownload } from '../src/lib/supabase/supabase-soap-download';
import type { CompanyBackupBundle } from '../src/shared/types';

function makeEmptyQuery(data: unknown = null) {
  const result = { data, error: null };
  const q: Record<string, unknown> = {
    maybeSingle: async () => ({ data: Array.isArray(data) ? (data[0] ?? null) : data, error: null }),
    single: async () => ({ data: Array.isArray(data) ? (data[0] ?? null) : data, error: null }),
    then: (resolve: (val: typeof result) => unknown) => Promise.resolve(result).then(resolve)
  };
  const proxy: unknown = new Proxy(q, {
    get(target, prop) {
      if (prop in target) return target[prop as keyof typeof target];
      return () => proxy;
    }
  });
  return proxy;
}

describe('Ola 1 Critico 3: Client Atomicity, Lock Safety & Fiscal Persistence', () => {
  const origUrl = process.env.VITE_SUPABASE_URL;
  const origStorage = globalThis.localStorage;
  const origWindow = globalThis.window;
  let spies: Array<{ mockRestore: () => void }> = [];
  let overriddenFunctions = false;

  beforeEach(() => {
    setGuestDemoMode(false);
    clearFielStatusCache();
    process.env.VITE_SUPABASE_URL = 'https://ci-mock.supabase.co';
  });

  afterEach(() => {
    for (const s of spies) s.mockRestore();
    spies = [];
    if (overriddenFunctions && supabase) {
      delete (supabase as unknown as Record<string, unknown>).functions;
      overriddenFunctions = false;
    }
    if (origUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = origUrl;
    if (origStorage !== undefined) {
      Object.defineProperty(globalThis, 'localStorage', { value: origStorage, configurable: true, writable: true });
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
    if (origWindow !== undefined) {
      Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    } else {
      delete (globalThis as Record<string, unknown>).window;
    }
    setGuestDemoMode(false);
    clearFielStatusCache();
  });

  test('1a. createCompany wires to create_company_with_seed_atomic RPC and rejects real RPC errors', async () => {
    expect(supabase).not.toBeNull();
    if (!supabase) return;

    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    spies.push(
      spyOn(supabase.auth, 'getUser').mockResolvedValue({ data: { user: { id: 'usr_1' } }, error: null } as never),
      spyOn(supabase, 'from').mockImplementation((() => makeEmptyQuery(null)) as never),
      spyOn(supabase, 'rpc').mockImplementation((async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return {
          data: {
            id: (args.p_company as Record<string, unknown>).id,
            company: args.p_company,
            accountsCount: (args.p_accounts as unknown[]).length,
            polizasCount: (args.p_polizas as unknown[]).length,
            movementsCount: (args.p_movements as unknown[]).length
          },
          error: null
        };
      }) as never)
    );

    const created = await supabaseCompaniesAndAccounts.createCompany({
      name: 'Atomicity Corp SA',
      rfc: 'ACO260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 10,
      initialBankName: 'BBVA',
      initialBankBalance: 50000,
      createOpeningEntry: true
    });

    expect(created.rfc).toBe('ACO260101AA1');
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]?.fn).toBe('create_company_with_seed_atomic');
    expect((rpcCalls[0]?.args.p_accounts as unknown[]).length).toBeGreaterThan(10);
    expect((rpcCalls[0]?.args.p_polizas as unknown[]).length).toBe(1);
    expect((rpcCalls[0]?.args.p_movements as unknown[]).length).toBe(2);

    // Real RPC error must NOT fall back to non-atomic insert
    spies.push(
      spyOn(supabase, 'rpc').mockResolvedValue({
        data: null,
        error: { code: '42501', message: 'UNAUTHORIZED_WORKSPACE' }
      } as never)
    );
    await expect(
      supabaseCompaniesAndAccounts.createCompany({
        name: 'Fail Corp',
        rfc: 'FCO260101AA1',
        regimenFiscal: '601',
        codigoPostal: '06600'
      })
    ).rejects.toThrow(/UNAUTHORIZED_WORKSPACE/);
  });

  test('1b. deleteCompanyFallbackInSupabase & clearCompanyChildTables blocked outside ci-mock and on real RPC errors', async () => {
    expect(supabase).not.toBeNull();
    if (!supabase) return;

    let touchedPeriodLocks = false;
    const mockClient = {
      from: (table: string) => {
        if (table === 'period_locks') touchedPeriodLocks = true;
        return makeEmptyQuery([]);
      }
    } as unknown as Parameters<typeof clearCompanyChildTables>[0];

    // Production mode: helpers throw immediately without touching period_locks
    process.env.VITE_SUPABASE_URL = 'https://utrtmhdoknthuitknfro.supabase.co';
    await expect(deleteCompanyFallbackInSupabase(mockClient, 'comp_1')).rejects.toThrow(/ci-mock/);
    await expect(clearCompanyChildTables(mockClient, 'comp_1')).rejects.toThrow(/ci-mock/);
    expect(touchedPeriodLocks).toBe(false);

    // Production mode: deleteCompany & restoreCompanyBackup must propagate even PGRST202 without fallback
    spies.push(
      spyOn(supabaseCompaniesAndAccounts, 'getCompanies').mockResolvedValue([
        { id: 'comp_1', name: 'A', rfc: 'AAA010101AAA', regimenFiscal: '601', currentYear: 2026, currentPeriod: 10, createdAt: '' } as never,
        { id: 'comp_2', name: 'B', rfc: 'BBB010101BBB', regimenFiscal: '601', currentYear: 2026, currentPeriod: 10, createdAt: '' } as never
      ]),
      spyOn(supabase.auth, 'getUser').mockResolvedValue({ data: { user: { id: 'usr_1' } }, error: null } as never),
      spyOn(supabase, 'from').mockImplementation(((table: string) => {
        if (table === 'period_locks') touchedPeriodLocks = true;
        return makeEmptyQuery([]);
      }) as never),
      spyOn(supabase, 'rpc').mockResolvedValue({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function' }
      } as never)
    );

    await expect(supabaseCompaniesAndAccounts.deleteCompany('comp_1')).rejects.toThrow(/Could not find the function/);
    await expect(
      supabaseBackupRestore.restoreCompanyBackup({
        version: '2.1',
        exportedAt: '',
        company: { id: 'comp_1', name: 'A', rfc: 'AAA010101AAA', regimenFiscal: '601', codigoPostal: '06600', maskFormat: 'XXX-XX-XXX', currentYear: 2026, currentPeriod: 10, createdAt: '' },
        accounts: [],
        cfdis: [],
        polizas: [],
        thirdParties: [],
        fixedAssets: [],
        periodLocks: [],
        taxParameters: []
      } as CompanyBackupBundle)
    ).rejects.toThrow(/Could not find the function/);
    expect(touchedPeriodLocks).toBe(false);

    // Even in ci-mock mode, real RPC error (42501 UNAUTHORIZED) must NOT fall back to deleteCompanyFallbackInSupabase
    process.env.VITE_SUPABASE_URL = 'https://ci-mock.supabase.co';
    spies.push(
      spyOn(supabase, 'rpc').mockResolvedValue({
        data: null,
        error: { code: '42501', message: 'UNAUTHORIZED_DELETE' }
      } as never)
    );
    await expect(supabaseCompaniesAndAccounts.deleteCompany('comp_1')).rejects.toThrow(/UNAUTHORIZED_DELETE/);
    expect(touchedPeriodLocks).toBe(false);
  });

  test('2. SAT SOAP & FIEL never fabricate synthetic 5000 / XAXX010101000 records when !isDemo', async () => {
    expect(supabase).not.toBeNull();
    if (!supabase) return;

    let insertedSatDownloadRow = false;
    spies.push(
      spyOn(supabase, 'from').mockImplementation(((table: string) => {
        if (table === 'companies') {
          return makeEmptyQuery({ rfc: 'EMP260101AA1', name: 'Empresa Real SA' });
        }
        if (table === 'sat_download_requests') {
          return {
            insert: async () => {
              insertedSatDownloadRow = true;
              return { error: null };
            }
          };
        }
        return makeEmptyQuery(null);
      }) as never)
    );

    Object.defineProperty(supabase, 'functions', {
      value: {
        invoke: async () => ({ data: { ok: true }, error: null })
      },
      configurable: true
    });
    overriddenFunctions = true;

    await expect(
      supabaseSoapDownload.executeSatSoapDownload({
        companyId: 'comp_prod_1',
        tipoSolicitud: 'RECIBIDOS',
        fechaInicial: '2026-10-01',
        fechaFinal: '2026-10-15',
        modoEjecucion: 'SANDBOX_CRYPTO'
      })
    ).rejects.toThrow(/sat-soap-sync/i);
    expect(insertedSatDownloadRow).toBe(false);

    await expect(
      supabaseFielAndSoap.saveFielCredentials({
        companyId: 'comp_prod_1',
        passphrase: 'secret'
      })
    ).rejects.toThrow(/sat-soap-sync/i);

    Object.defineProperty(supabase, 'functions', {
      value: {
        invoke: async () => ({ data: null, error: new Error('Edge timeout 504') })
      },
      configurable: true
    });

    await expect(
      supabaseSoapDownload.executeSatSoapDownload({
        companyId: 'comp_prod_1',
        tipoSolicitud: 'EMITIDOS',
        fechaInicial: '2026-10-01',
        fechaFinal: '2026-10-15',
        modoEjecucion: 'SAT_LIVE'
      })
    ).rejects.toThrow(/Edge timeout 504/);
  });

  test('3a. closeYearPoliza, baja, depreciation & inventory wire to atomic RPCs and propagate real errors', async () => {
    expect(supabase).not.toBeNull();
    if (!supabase) return;

    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    spies.push(
      spyOn(supabaseCompaniesAndAccounts, 'getCompanies').mockResolvedValue([
        { id: 'comp_rpc', name: 'RPC SA', rfc: 'RPC260101AA1', regimenFiscal: '601', currentYear: 2026, currentPeriod: 10, createdAt: '' } as never
      ]),
      spyOn(supabaseCompaniesAndAccounts, 'getAccounts').mockResolvedValue([
        { id: 'acc_102', companyId: 'comp_rpc', code: '102-01-001', name: 'Bancos', parentCode: '102', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '102.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
        { id: 'acc_156', companyId: 'comp_rpc', code: '156-01-001', name: 'Equipo', parentCode: '156', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '156.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
        { id: 'acc_171', companyId: 'comp_rpc', code: '171-01-001', name: 'Dep Acum', parentCode: '171', type: 'ACTIVO', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '171.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
        { id: 'acc_601', companyId: 'comp_rpc', code: '601-01-006', name: 'Gasto Dep', parentCode: '601', type: 'GASTOS', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '601.74', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
        { id: 'acc_501', companyId: 'comp_rpc', code: '501-01-001', name: 'Costo Ventas', parentCode: '501', type: 'COSTOS', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '501.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
        { id: 'acc_115', companyId: 'comp_rpc', code: '115-01-001', name: 'Inventario', parentCode: '115', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '115.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
        { id: 'acc_305', companyId: 'comp_rpc', code: '305-01-001', name: 'Resultado', parentCode: '305', type: 'CAPITAL', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '305.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
        { id: 'acc_401', companyId: 'comp_rpc', code: '401-01-001', name: 'Ventas', parentCode: '401', type: 'INGRESOS', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '401.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 1000, finalBalance: 1000 }
      ]),
      spyOn(supabaseReportsAndDashboard, 'getReports').mockResolvedValue({
        trialBalance: [
          { id: 'acc_305', companyId: 'comp_rpc', code: '305-01-001', name: 'Resultado', parentCode: '305', type: 'CAPITAL', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '305.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
          { id: 'acc_401', companyId: 'comp_rpc', code: '401-01-001', name: 'Ventas', parentCode: '401', type: 'INGRESOS', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '401.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 1000, finalBalance: 1000 }
        ],
        balanceSheet: {} as never,
        incomeStatement: {} as never
      } as never),
      spyOn(supabasePolizas, 'getPolizas').mockResolvedValue([]),
      spyOn(supabase, 'from').mockImplementation(((table: string) => {
        if (table === 'accounts') {
          return makeEmptyQuery([
            { id: 'acc_102', code: '102-01-001', name: 'Bancos', is_affectable: true },
            { id: 'acc_156', code: '156-01-001', name: 'Equipo', is_affectable: true },
            { id: 'acc_171', code: '171-01-001', name: 'Dep Acum', is_affectable: true },
            { id: 'acc_601', code: '601-01-006', name: 'Gasto Dep', is_affectable: true },
            { id: 'acc_501', code: '501-01-001', name: 'Costo Ventas', is_affectable: true },
            { id: 'acc_115', code: '115-01-001', name: 'Inventario', is_affectable: true },
            { id: 'acc_305', code: '305-01-001', name: 'Resultado', is_affectable: true },
            { id: 'acc_401', code: '401-01-001', name: 'Ventas', is_affectable: true }
          ]);
        }
        if (table === 'fixed_assets') {
          return makeEmptyQuery([
            {
              id: 'fa_1', company_id: 'comp_rpc', codigo: 'EQ-01', nombre: 'Laptop',
              categoria: 'COMPUTO_30', fecha_adquisicion: '2026-01-15',
              monto_original_inversion: 12000, tasa_anual_pct: 30, meses_depreciados_previos: 0,
              inpc_adquisicion: 130, inpc_medio_periodo: 136,
              cuenta_activo_code: '156-01-001', cuenta_dep_acum_code: '171-01-001', cuenta_gasto_dep_code: '601-01-006',
              estatus: 'ACTIVO', created_at: '2026-01-15'
            }
          ]);
        }
        if (table === 'companies') {
          return makeEmptyQuery({ id: 'comp_rpc', name: 'RPC SA', rfc: 'RPC260101AA1', regimen_fiscal: '601', codigo_postal: '06600', current_year: 2026, current_period: 10 });
        }
        if (table === 'period_locks') {
          return makeEmptyQuery({ is_locked: false });
        }
        return makeEmptyQuery([]);
      }) as never),
      spyOn(supabase, 'rpc').mockImplementation((async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return { data: { closed: true, polizaId: 'pol_rpc_1', folio: 9, inventory: {} }, error: null };
      }) as never)
    );

    const closeRes = await supabaseClosingAndVerification.closeYearPoliza('comp_rpc', false, 2025);
    expect(closeRes.closed).toBe(true);
    expect(closeRes.polizaId).toBe('pol_rpc_1');

    const depRes = await supabaseFiscalAndAssets.generateDepreciationPoliza('comp_rpc', 2026, 10);
    expect(depRes.id).toBe('pol_rpc_1');

    const bajaRes = await executeSupabaseFixedAssetBaja('fa_1', {
      fechaBaja: '2026-10-20',
      precioVenta: 0,
      generatePoliza: false
    });
    expect(bajaRes.companyId).toBe('comp_rpc');

    const invRes = await supabaseInventory.saveInventoryPeriodWithPoliza('comp_rpc', {
      inventory: {
        ejercicio: 2026,
        periodo: 10,
        initialInventory: 1000,
        purchasesOverride: 500,
        finalInventory: 300,
        method: 'ANALITICO'
      },
      poliza: {
        tipo: 'DIARIO',
        fecha: '2026-10-31',
        concepto: 'Costo de ventas',
        ejercicio: 2026,
        periodo: 10,
        movements: [
          { accountId: 'acc_501', referencia: 'CV', concepto: 'Costo', cargo: 1200, abono: 0 },
          { accountId: 'acc_115', referencia: 'CV', concepto: 'Inv', cargo: 0, abono: 1200 }
        ]
      },
      previousPolizaId: 'pol_old_inv'
    });
    expect(invRes.poliza.id).toBe('pol_rpc_1');

    expect(rpcCalls.map((c) => c.fn)).toEqual([
      'close_year_poliza_atomic',
      'apply_depreciation_poliza_atomic',
      'apply_fixed_asset_baja_atomic',
      'save_inventory_period_with_poliza_atomic'
    ]);
    expect(rpcCalls[0]?.args.p_switch_to_period_13).toBe(false);
    expect(rpcCalls[0]?.args.p_ejercicio).toBe(2025);
    expect(rpcCalls[3]?.args.p_previous_poliza_id).toBe('pol_old_inv');
  });

  test('4. Fiscal UI persistence: DeclaracionAnualTab saves via saveMutation & 605 inputs persist in annual_tax_snapshots', async () => {
    const tabSrc = readReportComponent('src/views/reportes/DeclaracionAnualTab.tsx');
    const bannersSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/views/reportes/DeclaracionAnualSyncBanners.tsx'), 'utf8');
    const invHookSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/views/fiscal-bancos/useInventarioCosto.ts'), 'utf8');

    expect(tabSrc).toContain('pagosProvisionalesEfectuados: syncedVal');
    expect(tabSrc).toContain('saveMutation.mutate(');
    expect(tabSrc).not.toContain('queryClient.setQueryData<AnnualTaxSummaryResponse>');
    expect(bannersSrc).toContain('loading={isSyncing}');
    expect(invHookSrc).toContain('saveInventoryPeriodWithPoliza');
    expect(invHookSrc).not.toContain("msg.includes('404')");

    expect(supabase).not.toBeNull();
    if (!supabase) return;

    const savedSnapshotPayloads: Array<Record<string, unknown>> = [];
    const savedTaxParamPayloads: Array<Record<string, unknown>> = [];
    let storedSnapshot: Record<string, unknown> | null = null;
    let storedTaxP13: Record<string, unknown> | null = null;

    spies.push(
      spyOn(supabase, 'from').mockImplementation(((table: string) => {
        if (table === 'companies') {
          return makeEmptyQuery({ id: 'comp_605', name: 'Persona Física', rfc: 'PEFE800101AA1', regimen_fiscal: '605', codigo_postal: '06600', current_year: 2026, current_period: 12 });
        }
        if (table === 'period_locks') {
          return makeEmptyQuery({ is_locked: false });
        }
        if (table === 'annual_tax_snapshots') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: storedSnapshot, error: null })
                })
              })
            }),
            upsert: async (row: Record<string, unknown>) => {
              savedSnapshotPayloads.push(row);
              storedSnapshot = row;
              return { error: null };
            }
          };
        }
        if (table === 'tax_parameters') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  order: async () => ({ data: storedTaxP13 ? [storedTaxP13] : [], error: null }),
                  in: () => ({
                    order: () => ({
                      limit: async () => ({ data: storedTaxP13 ? [storedTaxP13] : [], error: null })
                    })
                  })
                })
              })
            }),
            upsert: async (row: Record<string, unknown>) => {
              savedTaxParamPayloads.push(row);
              storedTaxP13 = row;
              return { error: null };
            }
          };
        }
        return makeEmptyQuery([]);
      }) as never)
    );

    const summaryAfterSave = await supabaseAnnualTax.saveAnnualTaxInputs('comp_605', {
      companyId: 'comp_605',
      ejercicio: 2026,
      inpcCierreAnterior: 137.949,
      inpcCierreActual: 143.042,
      cucaInicial: 0,
      aportacionesCapital: 0,
      reduccionesCapital: 0,
      cufinInicial: 0,
      dividendosPagados: 0,
      ptuPagadaAnterior: 0,
      noDeduciblesManual: 0,
      deduccionesPersonales: 12000,
      pagosProvisionalesEfectuados: 48500,
      sueldos605Inputs: {
        interesesHipotecariosD05: 15000,
        interesesBancarios614: 3200,
        isrRetenidoBancos614: 480,
        nivelColegiaturaD10: 'PRIMARIA'
      }
    });

    expect(savedSnapshotPayloads).toHaveLength(1);
    expect(savedSnapshotPayloads[0]?.sueldos_605_inputs).toEqual({
      interesesHipotecariosD05: 15000,
      interesesBancarios614: 3200,
      isrRetenidoBancos614: 480,
      nivelColegiaturaD10: 'PRIMARIA'
    });
    expect(savedTaxParamPayloads).toHaveLength(1);
    expect(savedTaxParamPayloads[0]?.periodo).toBe(13);
    expect(savedTaxParamPayloads[0]?.pagos_provisionales_anteriores).toBe(48500);
    expect(summaryAfterSave.determination.pagosProvisionalesEfectuados).toBe(48500);
    expect(summaryAfterSave.inputs.sueldos605Inputs?.nivelColegiaturaD10).toBe('PRIMARIA');

    // Verify personal-605-mode Cloud persistence helpers route via annualTaxClient -> supabaseAnnualTax (no direct lib/supabase in views)
    Object.defineProperty(globalThis, 'window', {
      value: {
        location: { hostname: 'app.librepaq.com', search: '' },
        dispatchEvent: () => true
      },
      configurable: true,
      writable: true
    });
    const getSummarySpy = spyOn(supabaseAnnualTax, 'getAnnualTaxSummary');
    const saveInputsSpy = spyOn(supabaseAnnualTax, 'saveAnnualTaxInputs');
    spies.push(getSummarySpy, saveInputsSpy);

    const hydrated = await hydrateSueldos605ManualInputs('comp_605', 2026);
    expect(hydrated.inputs.interesesHipotecariosD05).toBe(15000);
    expect(hydrated.inputs.nivelColegiaturaD10).toBe('PRIMARIA');
    expect(getSummarySpy).toHaveBeenCalledTimes(1);

    const persisted = await persistSueldos605ManualInputs(
      'comp_605',
      2026,
      {
        interesesHipotecariosD05: 20000,
        interesesBancarios614: 1000,
        isrRetenidoBancos614: 100,
        nivelColegiaturaD10: 'PREESCOLAR'
      },
      hydrated.snapshotInputs
    );
    expect(saveInputsSpy).toHaveBeenCalledTimes(1);
    expect(persisted.inputs.nivelColegiaturaD10).toBe('PREESCOLAR');
    expect((storedSnapshot as Record<string, unknown> | null)?.sueldos_605_inputs).toEqual({
      interesesHipotecariosD05: 20000,
      interesesBancarios614: 1000,
      isrRetenidoBancos614: 100,
      nivelColegiaturaD10: 'PREESCOLAR'
    });
  });
});
