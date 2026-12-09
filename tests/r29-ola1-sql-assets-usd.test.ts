import './setup-test-db';
import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Hono } from 'hono';
import {
  createAccountRecord,
  createCompanyRecord,
  createPolizaTransaction,
  db,
  deleteCompanyRecord,
  getPolizas,
  initDatabase,
  setPeriodLock
} from '../src/server/db';
import { ensureBaseTables } from '../src/server/db-ddl';
import { ensureOptionalColumnMigrations } from '../src/server/db-migrations';
import { deactivateOrphanAccountingRules, ensureAccountingRulesTable } from '../src/server/repositories/accounting-rules.repo';
import { autoMatchBankLinesTransaction, deleteBankStatementLineTransaction } from '../src/server/repositories/bank.repo';
import { ensureBankN1MatchesTable } from '../src/server/repositories/bank-n1.repo';
import { getPolizaById } from '../src/server/repositories/polizas.repo';
import { accountsRoutes } from '../src/server/routes/accounts.routes';
import { polizasRoutes } from '../src/server/routes/polizas.routes';
import { buildDepreciationPolizaPlan, computeFixedAssetWithDepreciation } from '../src/shared/engine/fixed-assets.engine';
import { buildExchangeFluctuationMovements } from '../src/shared/engine/tax-provision-helpers';
import { sumCents } from '../src/shared/engine/invariants-and-math';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import type { AccountWithBalance, FiscalWorkpaperResponse, PolizaMovement } from '../src/shared/types';
import { supabase } from '../src/lib/supabase';
import { executeDeleteBankStatementLine } from '../src/lib/supabase/supabase-bank-unmatch';
import { supabaseClosingAndVerification } from '../src/lib/supabase/supabase-closing-verification';
import { fetchSupabaseDepreciationHistoryMap } from '../src/lib/supabase/supabase-fiscal-assets-history';
import { supabasePolizas } from '../src/lib/supabase/supabase-polizas';
import { revertSupabaseAssetLinksForDeletedPoliza } from '../src/lib/supabase/supabase-polizas-asset-links';
import { mapSupabasePoliza } from '../src/lib/supabase/supabase-polizas-mappers';
import { supabaseCompaniesAndAccounts } from '../src/lib/supabase/supabase-companies-accounts';
import { supabaseReportsAndDashboard } from '../src/lib/supabase/supabase-reports-dashboard';
import { PolizaMovementAmountCells } from '../src/views/polizas/PolizaMovementAmountCells';
import { downloadCatalogoTemplateCsv, exportCatalogoCsv } from '../src/lib/services/catalogo-csv-export';
import { parseCatalogoCsvWithReport } from '../src/lib/services/catalogo-csv.service';

const ROOT = join(import.meta.dir, '..');
const readText = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const SQL_R29 = readText('supabase/migrations/20261207000001_ronda29_hotfixes_rls_multimoneda.sql');

function makeSeedAccountsWithBalances(): AccountWithBalance[] {
  return BASE_COMPANY_ACCOUNTS.map((a, idx) => ({
    ...a,
    id: `acc-${idx}-${a.code}`,
    companyId: 'comp_r29_fx',
    initialBalance: a.initialBalance ?? 0,
    initialBalanceComputed: a.initialBalance ?? 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: a.initialBalance ?? 0
  }));
}

function makeMockWorkpaper(diffMxn: number, saldoUsd: number, tcPromedio = 19, tcDof = 20): FiscalWorkpaperResponse {
  return {
    company: {
      id: 'comp_r29_fx',
      name: 'FX R29 SA de CV',
      rfc: 'FXR260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06600',
      maskFormat: 'XXX-XX-XXX',
      currentYear: 2026,
      currentPeriod: 10,
      createdAt: '2026-01-01T00:00:00Z'
    },
    ejercicio: 2026,
    periodo: 10,
    parameters: {
      companyId: 'comp_r29_fx',
      ejercicio: 2026,
      coeficienteUtilidad: 0.2,
      perdidasFiscalesPendientes: 0,
      pagosProvisionalesAnteriores: 0,
      saldoFavorIvaAnterior: 0,
      tipoCambioDofCierre: tcDof
    },
    isrProvisional: {
      regimenClave: '601',
      esResico: false,
      ingresosPeriodo: 10000,
      ingresosAcumuladosEjercicio: 10000,
      deduccionesAutorizadasPeriodo: 0,
      coeficienteUtilidadAplicado: 0.2,
      utilidadFiscalEstimada: 2000,
      perdidasFiscalesAplicadas: 0,
      baseGravableIsr: 2000,
      tasaIsrPct: 30,
      isrCausado: 600,
      pagosProvisionalesPrevios: 0,
      isrRetenidoPeriodo: 0,
      isrNetoAPagar: 600
    },
    ivaDefinitivo: {
      actosGravadosCobrado16: 10000,
      ivaTrasladadoCobrado: 1600,
      ivaAcreditablePagado: 0,
      ivaRetenidoPorPagar: 0,
      saldoFavorIvaAcreditable: 0,
      ivaNetoAPagar: 1600,
      saldoFavorIvaRemanente: 0
    },
    fluctuacionCambiaria: {
      cfdisUsdCount: 2,
      saldoMonedaExtranjeraUsd: saldoUsd,
      tipoCambioPromedioRegistro: tcPromedio,
      tipoCambioDofCierre: tcDof,
      valuacionLibrosMxn: saldoUsd * tcPromedio,
      valuacionCierreDofMxn: saldoUsd * tcDof,
      diferenciaCambiariaMxn: diffMxn,
      tipoDiferencia: diffMxn >= 0 ? 'UTILIDAD_CAMBIARIA' : 'PERDIDA_CAMBIARIA'
    },
    resumenLineaCapturaSat: {
      isrProvisionalAPagar: 600,
      ivaDefinitivoAPagar: 1600,
      retencionesIsrPorEnterar: 0,
      retencionesIvaPorEnterar: 0,
      totalEstimadoDia17: 2200
    }
  };
}

describe('Ronda 29 / Ola 1 — SQL Hotfixes, RLS, FX Real NIF B-15, Activos y Catalogo USD', () => {
  initDatabase();
  const createdCompanyIds: string[] = [];
  let activeSpy: ReturnType<typeof spyOn> | null = null;

  afterEach(() => {
    if (activeSpy) {
      activeSpy.mockRestore();
      activeSpy = null;
    }
  });

  afterAll(() => {
    for (const id of createdCompanyIds) {
      try { deleteCompanyRecord(id); } catch { /* ignore */ }
    }
  });

  test('1. [SQL Migration] 20261207000001 cubre CR-01, CR-02, CR-03, CR-04, AL-02, AL-13 y AL-14', () => {
    expect(SQL_R29).toContain('DROP CONSTRAINT IF EXISTS chk_despacho_branding_scope_key');
    expect(SQL_R29).toContain("regexp_replace(company_id, '([^a-zA-Z0-9_-])', '\\\\\\1', 'g')");
    expect(SQL_R29).toContain('_[0-9]{4}_P(0?[1-9]|1[0-3])$');
    expect(SQL_R29).toContain('ADD COLUMN IF NOT EXISTS cargo_me numeric(18,2)');
    expect(SQL_R29).toContain('ADD COLUMN IF NOT EXISTS abono_me numeric(18,2)');
    expect(SQL_R29).toContain('ADD COLUMN IF NOT EXISTS tipo_cambio numeric(12,6)');
    expect(SQL_R29).toContain('REVOKE ALL ON TABLE public.fixed_asset_depreciation_entries FROM anon');
    expect(SQL_R29).toContain('FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE');
    expect(SQL_R29).toContain('OLD.currency IS DISTINCT FROM NEW.currency');
    expect(SQL_R29).toContain("has_company_role(company_id, 'AUXILIAR')");
    expect(SQL_R29).toContain("REVERSE_PARTIAL:' || OLD.poliza_id || ':%");
    expect(SQL_R29).toContain("REVERSE_PARTIAL:' || v_pol_rec.id || ':%");
    expect(SQL_R29).toContain('CREATE OR REPLACE FUNCTION public.delete_poliza_atomic(');
    expect(SQL_R29).toContain('CREATE OR REPLACE FUNCTION public.delete_bank_statement_line_atomic(');
    expect(SQL_R29).toContain('FOR UPDATE');
  });

  test('2. [CR-03 + CR-04] Persiste e hidrata reversedPolizaId, systemJobKey y cargoMe/abonoMe/tipoCambio en SQLite, HTTP y Cloud mapper', async () => {
    const mem = new Database(':memory:');
    ensureBaseTables(mem);
    ensureOptionalColumnMigrations(mem);
    ensureOptionalColumnMigrations(mem);
    const cols = mem.query('PRAGMA table_info(poliza_movements)').all() as Array<{ name: string }>;
    expect(cols.some((c) => c.name === 'cargo_me')).toBe(true);
    expect(cols.some((c) => c.name === 'abono_me')).toBe(true);
    expect(cols.some((c) => c.name === 'tipo_cambio')).toBe(true);
    mem.close();

    const comp = createCompanyRecord({
      name: 'FX Hydrate R29 SA',
      rfc: 'FXH260101AA2',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 10,
      userId: 'owner_r29'
    });
    createdCompanyIds.push(comp.id);

    const accBankUsd = createAccountRecord({
      companyId: comp.id,
      code: '102-02-099',
      name: 'Banco USD R29',
      parentCode: '102-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '102.02',
      currency: 'USD',
      initialBalance: 0
    });
    const accIng = createAccountRecord({
      companyId: comp.id,
      code: '401-01-099',
      name: 'Ventas R29',
      parentCode: '401-00-000',
      type: 'INGRESOS',
      nature: 'ACREEDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '401.01',
      initialBalance: 0
    });

    const app = new Hono().basePath('/api');
    app.route('/', polizasRoutes);
    const postRes = await app.request('/api/polizas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'owner_r29' },
      body: JSON.stringify({
        companyId: comp.id,
        tipo: 'INGRESO',
        fecha: '2026-10-15',
        concepto: 'Cobro USD Real',
        origin: 'MANUAL',
        movements: [
          { accountId: accBankUsd.id, referencia: 'F-1', concepto: 'Cobro 100 USD', cargo: 1950, abono: 0, cargoMe: 100, abonoMe: 0, tipoCambio: 19.5 },
          { accountId: accIng.id, referencia: 'F-1', concepto: 'Ingreso', cargo: 0, abono: 1950 }
        ]
      })
    });
    expect(postRes.status).toBe(201);
    const created = (await postRes.json()) as { id: string; movements: PolizaMovement[] };
    expect(created.movements[0]?.cargoMe).toBe(100);
    expect(created.movements[0]?.tipoCambio).toBe(19.5);

    const fetched = getPolizaById(created.id)!;
    expect(fetched.movements[0]?.cargoMe).toBe(100);
    expect(fetched.movements[0]?.tipoCambio).toBe(19.5);

    db.prepare('UPDATE polizas SET reversed_poliza_id = ?, system_job_key = ? WHERE id = ?').run('pol_orig_1', 'REVERSE_PARTIAL:pol_orig_1:uuid1', created.id);
    const listPol = getPolizas(comp.id).find((p) => p.id === created.id)!;
    expect(listPol.reversedPolizaId).toBe('pol_orig_1');
    expect(listPol.systemJobKey).toBe('REVERSE_PARTIAL:pol_orig_1:uuid1');

    const mapped = mapSupabasePoliza(
      {
        id: 'p_sb',
        company_id: comp.id,
        folio: 1,
        tipo: 'DIARIO',
        fecha: '2026-10-15',
        ejercicio: 2026,
        periodo: 10,
        concepto: 'Reversa',
        reversed_poliza_id: 'pol_orig_1',
        system_job_key: 'REVERSE_PARTIAL:pol_orig_1:uuid1'
      },
      [
        {
          id: 'm1',
          poliza_id: 'p_sb',
          account_id: accBankUsd.id,
          account_code: accBankUsd.code,
          account_name: accBankUsd.name,
          cargo: 1950,
          abono: 0,
          cargo_me: 100,
          abono_me: 0,
          tipo_cambio: 19.5
        }
      ]
    );
    expect(mapped.reversedPolizaId).toBe('pol_orig_1');
    expect(mapped.systemJobKey).toBe('REVERSE_PARTIAL:pol_orig_1:uuid1');
    expect(mapped.movements[0]?.cargoMe).toBe(100);
    expect(mapped.movements[0]?.tipoCambio).toBe(19.5);
  });

  test('3. [CR-04 FX Engine + UI] Valuación NIF B-15 exacta por ME sin prorratear 102 USD ni invertir pasivos; UI captura USD + TC', () => {
    const baseAccs = makeSeedAccountsWithBalances();
    const acc102: AccountWithBalance = {
      id: 'acc_102_usd', companyId: 'comp_r29_fx', code: '102-02-001', name: 'Banco USD',
      parentCode: '102-00-000', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true,
      satGroupCode: '102.02', currency: 'USD', initialBalance: 0, initialBalanceComputed: 0,
      periodCharges: 9500, periodCredits: 0, finalBalance: 9500
    };
    const acc105: AccountWithBalance = {
      id: 'acc_105_usd', companyId: 'comp_r29_fx', code: '105-02-001', name: 'Clientes USD',
      parentCode: '105-00-000', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true,
      satGroupCode: '105.02', currency: 'USD', initialBalance: 0, initialBalanceComputed: 0,
      periodCharges: 38000, periodCredits: 0, finalBalance: 38000
    };
    const acc201: AccountWithBalance = {
      id: 'acc_201_usd', companyId: 'comp_r29_fx', code: '201-02-001', name: 'Proveedores USD',
      parentCode: '201-00-000', type: 'PASIVO', nature: 'ACREEDORA', level: 3, isAffectable: true,
      satGroupCode: '201.02', currency: 'USD', initialBalance: 0, initialBalanceComputed: 0,
      periodCharges: 0, periodCredits: 19000, finalBalance: 19000
    };

    const exactRes = buildExchangeFluctuationMovements(makeMockWorkpaper(1500, 1500, 19, 20), [...baseAccs, acc102, acc105, acc201], {
      movements: [
        { accountId: 'acc_102_usd', cargo: 9500, abono: 0, cargoMe: 500, abonoMe: 0, tipoCambio: 19 },
        { accountId: 'acc_105_usd', cargo: 38000, abono: 0, cargoMe: 2000, abonoMe: 0, tipoCambio: 19 },
        { accountId: 'acc_201_usd', cargo: 0, abono: 19000, cargoMe: 0, abonoMe: 1000, tipoCambio: 19 }
      ]
    });
    expect(exactRes.movements.find((m) => m.accountCode === '102-02-001')?.cargo).toBe(500);
    expect(exactRes.movements.find((m) => m.accountCode === '105-02-001')?.cargo).toBe(2000);
    expect(exactRes.movements.find((m) => m.accountCode === '201-02-001')?.abono).toBe(1000);
    expect(sumCents(exactRes.movements.map((m) => m.cargo))).toBe(sumCents(exactRes.movements.map((m) => m.abono)));

    const noMeRes = buildExchangeFluctuationMovements(makeMockWorkpaper(-500, 0, 19, 20), [
      ...baseAccs,
      acc102,
      { ...acc105, periodCharges: 19000, finalBalance: 19000 },
      acc201
    ]);
    expect(noMeRes.movements.some((m) => m.accountCode === '102-02-001')).toBe(false);
    expect(noMeRes.movements.some((m) => m.accountCode === '105-02-001')).toBe(false);
    expect(noMeRes.movements.find((m) => m.accountCode === '201-02-001')?.abono).toBe(500);

    const dummyRefs = { current: [] as (HTMLInputElement | null)[] };
    const usdHtml = renderToStaticMarkup(
      createElement(PolizaMovementAmountCells, {
        idx: 0,
        mov: { accountId: 'acc_102_usd', referencia: '', concepto: '', cargo: 1950, abono: 0, cargoMe: 100, abonoMe: null, tipoCambio: 19.5 },
        movementsCount: 1,
        isLastRow: true,
        difference: 0,
        affectableAccounts: [acc102],
        accountRefs: dummyRefs,
        cargoRefs: dummyRefs,
        abonoRefs: dummyRefs,
        setMovements: () => undefined,
        applyBalanceToRow: () => undefined,
        onRowFocus: () => undefined,
        onDeleteRow: () => undefined,
        autoBalanceDifference: () => undefined,
        onLastRowSubmitFocus: () => undefined
      })
    );
    expect(usdHtml).toContain('Cargo USD');
    expect(usdHtml).toContain('Tipo de cambio');
    expect(usdHtml).toContain('Abono USD');

    const mxnHtml = renderToStaticMarkup(
      createElement(PolizaMovementAmountCells, {
        idx: 0,
        mov: { accountId: 'acc_mxn', referencia: '', concepto: '', cargo: 100, abono: 0 },
        movementsCount: 1,
        isLastRow: true,
        difference: 0,
        affectableAccounts: [{ ...acc102, id: 'acc_mxn', currency: 'MXN' }],
        accountRefs: dummyRefs,
        cargoRefs: dummyRefs,
        abonoRefs: dummyRefs,
        setMovements: () => undefined,
        applyBalanceToRow: () => undefined,
        onRowFocus: () => undefined,
        onDeleteRow: () => undefined,
        autoBalanceDifference: () => undefined,
        onLastRowSubmitFocus: () => undefined
      })
    );
    expect(mxnHtml).not.toContain('Cargo USD');
  });

  test('4. [CR-02 + AL-11 + AL-12 + ME-02] closeYearPoliza envía current_year, paginación historial activos, fechaBaja al corte y rollback sin doble decremento', async () => {
    const assetCut = computeFixedAssetWithDepreciation(
      {
        id: 'fa_baja',
        companyId: 'c1',
        codigo: 'AF-BAJA',
        nombre: 'Camioneta',
        categoria: 'COMPUTO_30',
        fechaAdquisicion: '2026-01-10',
        montoOriginalInversion: 120000,
        tasaAnualPct: 30,
        mesesDepreciadosPrevios: 3,
        inpcAdquisicion: 130,
        inpcMedioPeriodo: 136,
        cuentaActivoCode: '156-01-001',
        cuentaDepAcumCode: '171-01-001',
        cuentaGastoDepCode: '601-01-006',
        estatus: 'BAJA',
        fechaBaja: '2026-06-15',
        cfdiUuid: null,
        createdAt: '2026-01-10'
      },
      { ejercicio: 2026, periodo: 5, mesesDepreciadosAlCorte: 3 }
    );
    expect(assetCut.depreciacionMensualContable).toBeGreaterThan(0);

    const planCut = buildDepreciationPolizaPlan(
      [{
        id: 'fa_baja', companyId: 'c1', codigo: 'AF-HIST-CAP', nombre: 'Equipo',
        categoria: 'COMPUTO_30', fechaAdquisicion: '2026-01-01', montoOriginalInversion: 12000,
        tasaAnualPct: 30, mesesDepreciadosPrevios: 40, inpcAdquisicion: 130, inpcMedioPeriodo: 136,
        cuentaActivoCode: '156-01-001', cuentaDepAcumCode: '171-01-001', cuentaGastoDepCode: '601-01-006',
        estatus: 'ACTIVO',
        cfdiUuid: null,
        createdAt: '2026-01-01'
      }],
      BASE_COMPANY_ACCOUNTS.map((a, i) => ({ ...a, id: `a_${i}`, companyId: 'c1' })),
      'Febrero 2026',
      { ejercicio: 2026, periodo: 2, mesesDepreciadosAlCorteByAssetId: new Map([['fa_baja', 1]]) }
    );
    expect(planCut.movements.some((m) => m.referencia === 'DEP-AF-HIST-CAP')).toBe(true);

    if (supabase) {
      const page1 = Array.from({ length: 1000 }, (_, i) => ({ asset_id: `a_${i}`, ejercicio: 2026, periodo: 1 }));
      const page2 = [{ asset_id: 'a_last', ejercicio: 2026, periodo: 2 }];
      const ranges: number[] = [];
      let companyUpdatePayload: unknown = null;
      let fallbackRevertCalled = false;
      let deletedEntriesTable = false;

      activeSpy = spyOn(supabase, 'from').mockImplementation((table: string) => {
        const b: Record<string, unknown> = {
          select: () => b,
          delete: () => {
            if (table === 'fixed_asset_depreciation_entries') deletedEntriesTable = true;
            if (table === 'fixed_assets') fallbackRevertCalled = true;
            return b;
          },
          update: (payload: Record<string, unknown>) => {
            if (table === 'companies') companyUpdatePayload = payload;
            return b;
          },
          eq: () => b,
          in: () => b,
          order: () => b,
          range: async (from: number) => {
            ranges.push(from);
            return { data: from === 0 ? page1 : from === 1000 ? page2 : [], error: null };
          },
          maybeSingle: async () => ({ data: { is_locked: false, company_id: 'comp_pag', ejercicio: 2026, periodo: 10 }, error: null }),
          then: (res: (v: unknown) => void) => res({ data: table === 'polizas' ? [{ id: 'p_x', ejercicio: 2026, periodo: 10 }] : [], error: null })
        };
        return b as never;
      });

      const histMap = await fetchSupabaseDepreciationHistoryMap(
        'comp_pag',
        [{ id: 'a_last', mesesDepreciadosPrevios: 1 }],
        2026,
        2
      );
      expect(ranges).toEqual([0, 1000]);
      expect(histMap.mesesAlCorteByAssetId.get('a_last')).toBe(1);
      expect(histMap.depreciatedAssetIdsInPeriod.has('a_last')).toBe(true);

      const rpcSpy = spyOn(supabase, 'rpc').mockImplementation((async (fn: string) => {
        if (fn === 'delete_poliza_atomic') return { data: { deleted: true }, error: null };
        return { data: null, error: { message: 'TypeError: getaddrinfo ENOTFOUND ci-mock.supabase.co' } };
      }) as never);
      await supabasePolizas.deletePoliza('p_x');
      expect(deletedEntriesTable).toBe(false);

      await revertSupabaseAssetLinksForDeletedPoliza({
        companyId: 'comp_pag', polizaId: 'p_x', concepto: 'Depreciación mensual', origin: 'DEPRECIACION', referencias: []
      });
      expect(deletedEntriesTable).toBe(true);
      expect(fallbackRevertCalled).toBe(false);

      const compSpy = spyOn(supabaseCompaniesAndAccounts, 'getCompanies').mockResolvedValue([
        { id: 'comp_pag', name: 'Close', rfc: 'CLO260101AA1', regimenFiscal: '601', currentYear: 2024, currentPeriod: 12, createdAt: '' } as never
      ]);
      const repSpy = spyOn(supabaseReportsAndDashboard, 'getReports').mockResolvedValue({
        trialBalance: [
          { id: 'ar', companyId: 'comp_pag', code: '305-01-001', name: 'Res', parentCode: '305', type: 'CAPITAL', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '305.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 },
          { id: 'ai', companyId: 'comp_pag', code: '401-01-001', name: 'Ing', parentCode: '401', type: 'INGRESOS', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '401.01', currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 100, finalBalance: 100 }
        ],
        balanceSheet: {} as never,
        incomeStatement: {} as never
      } as never);
      const getPolSpy = spyOn(supabasePolizas, 'getPolizas').mockResolvedValue([]);
      const crtSpy = spyOn(supabasePolizas, 'createPoliza').mockResolvedValue({ id: 'p_close' } as never);
      try {
        await supabaseClosingAndVerification.closeYearPoliza('comp_pag', true, 2025);
        expect(companyUpdatePayload).toEqual({ current_year: 2025, current_period: 13 });
      } finally {
        rpcSpy.mockRestore();
        compSpy.mockRestore();
        repSpy.mockRestore();
        getPolSpy.mockRestore();
        crtSpy.mockRestore();
      }
    }
  });

  test('5. [AL-13 + ME-01/ME-04 + Catálogo USD] Bancos P13 autoMatch/delete atómico, DELETE /accounts try-catch, rules is_affectable y CSV Moneda', async () => {
    const comp = createCompanyRecord({
      name: 'Operativa R29 SA',
      rfc: 'OPR260101AA5',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 13,
      userId: 'owner_r29'
    });
    createdCompanyIds.push(comp.id);

    const accBank = createAccountRecord({
      companyId: comp.id,
      code: '102-01-099',
      name: 'Banco R29',
      parentCode: '102-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '102.01',
      initialBalance: 0
    });
    const accIng = createAccountRecord({
      companyId: comp.id,
      code: '401-01-098',
      name: 'Ingresos R29',
      parentCode: '401-00-000',
      type: 'INGRESOS',
      nature: 'ACREEDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '401.01',
      initialBalance: 0
    });
    const accNoAff = createAccountRecord({
      companyId: comp.id,
      code: '601-99-000',
      name: 'Gastos Mayor R29',
      parentCode: '600-00-000',
      type: 'GASTOS',
      nature: 'DEUDORA',
      level: 2,
      isAffectable: false,
      satGroupCode: '601.00',
      initialBalance: 0
    });

    const polP13 = createPolizaTransaction({
      companyId: comp.id,
      tipo: 'INGRESO',
      fecha: '2026-12-31',
      ejercicio: 2026,
      periodo: 13,
      concepto: 'Ajuste P13',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: accBank.id, referencia: 'P13', concepto: 'Dep P13', cargo: 500, abono: 0 },
        { accountId: accIng.id, referencia: 'P13', concepto: 'Ing P13', cargo: 0, abono: 500 }
      ]
    });
    setPeriodLock(comp.id, 2026, 12, true);
    ensureBankN1MatchesTable(db);
    db.prepare(`
      INSERT INTO bank_statement_lines (id, company_id, account_id, fecha, ejercicio, periodo, referencia, descripcion, cargo_banco, abono_banco)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('bline_p13', comp.id, accBank.id, '2026-12-31', 2026, 13, 'P13', 'Depósito P13', 0, 500);

    const matchRes = autoMatchBankLinesTransaction(comp, accBank.id, 2026, 13);
    expect(matchRes?.matchedCount).toBe(1);

    db.prepare('INSERT INTO bank_statement_matches (id, company_id, bank_line_id, movement_id, poliza_id) VALUES (?, ?, ?, ?, ?)').run(
      'bm_1', comp.id, 'bline_p13', polP13.movements[0]!.id, polP13.id
    );
    const delBank = deleteBankStatementLineTransaction('bline_p13');
    expect(delBank.deleted).toBe(true);
    expect(db.query('SELECT id FROM bank_statement_lines WHERE id = ?').get('bline_p13')).toBeNull();
    expect(db.query('SELECT id FROM bank_statement_matches WHERE bank_line_id = ?').get('bline_p13')).toBeNull();

    const rpcCalls: string[] = [];
    const mockClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { company_id: comp.id, account_id: accBank.id, ejercicio: 2026, periodo: 13 },
              error: null
            })
          })
        })
      }),
      rpc: async (name: string) => {
        rpcCalls.push(name);
        return { data: { deleted: true }, error: null };
      }
    };
    const cloudDel = await executeDeleteBankStatementLine('bline_sb', {
      client: mockClient as never,
      assertPeriodOpen: async () => undefined
    });
    expect(rpcCalls).toEqual(['delete_bank_statement_line_atomic']);
    expect(cloudDel.linePeriod).toBe(13);

    ensureAccountingRulesTable(db);
    db.prepare(`
      INSERT INTO accounting_rules (id, company_id, name, direction, operation_account_code, is_active)
      VALUES (?, ?, ?, 'RECIBIDO', ?, 1)
    `).run('rule_non_aff', comp.id, 'Regla Mayor', accNoAff.code);
    const deactivated = deactivateOrphanAccountingRules(comp.id);
    expect(deactivated.deactivated).toContain('rule_non_aff');

    setPeriodLock(comp.id, 2026, 12, false);
    const accInit = createAccountRecord({
      companyId: comp.id,
      code: '105-01-097',
      name: 'Con Saldo Ini',
      parentCode: '105-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '105.01',
      initialBalance: 100
    });
    const app = new Hono().basePath('/api');
    app.route('/', accountsRoutes);
    const delInitRes = await app.request(`/api/accounts/${accInit.id}`, {
      method: 'DELETE',
      headers: { 'X-User-Id': 'owner_r29' }
    });
    expect(delInitRes.status).toBe(400);
    const delInitBody = (await delInitRes.json()) as { error: string };
    expect(delInitBody.error).toContain('saldo inicial');

    // Con periodo cerrado, try/catch captura error sin responder 500
    setPeriodLock(comp.id, 2026, 12, true);
    const delLockedRes = await app.request(`/api/accounts/${accInit.id}`, {
      method: 'DELETE',
      headers: { 'X-User-Id': 'owner_r29' }
    });
    expect(delLockedRes.status).toBeGreaterThanOrEqual(400);
    expect(delLockedRes.status).toBeLessThan(500);

    const parsedCsv = parseCatalogoCsvWithReport(
      'Código Cuenta,Nombre de la Cuenta,Código Agrupador SAT,Rubro,Naturaleza,Nivel,Afectable,Saldo Inicial,Cuenta Padre,Moneda\n102-02-001,Banco Dólares,102.02,ACTIVO,DEUDORA,3,Sí,0,102-00-000,USD'
    );
    expect(parsedCsv.rows[0]?.currency).toBe('USD');
    expect(typeof downloadCatalogoTemplateCsv).toBe('function');
    expect(typeof exportCatalogoCsv).toBe('function');
  });

  test('6. [Compuertas] Todos los archivos src/ de r29-sql-core cumplen <= 350 líneas y 0 : any', () => {
    const ownedSrcFiles = [
      'src/server/db-ddl.ts',
      'src/server/db-migrations.ts',
      'src/lib/supabase/supabase-polizas.ts',
      'src/lib/supabase/supabase-polizas-asset-links.ts',
      'src/lib/supabase/supabase-fiscal-assets-history.ts',
      'src/lib/supabase/supabase-fiscal-assets-dep.ts',
      'src/lib/supabase/supabase-fiscal-assets.ts',
      'src/server/repositories/polizas-asset-links.repo.ts',
      'src/server/routes/polizas.routes.ts',
      'src/server/repositories/fixed-assets-history.repo.ts',
      'src/shared/engine/fixed-assets.engine.ts',
      'src/shared/types/core.types.ts',
      'src/views/polizas/poliza-editor.types.ts',
      'src/views/polizas/PolizaMovementAmountCells.tsx',
      'src/server/repositories/polizas-write.repo.ts',
      'src/server/repositories/polizas.repo.ts',
      'src/lib/supabase/supabase-polizas-locks.ts',
      'src/lib/supabase/supabase-polizas-mappers.ts',
      'src/shared/engine/tax-provision-helpers.ts',
      'src/lib/supabase/supabase-closing-verification.ts',
      'src/server/routes/accounts.routes.ts',
      'src/server/repositories/bank.repo.ts',
      'src/server/repositories/bank-reconciliation-helpers.ts',
      'src/lib/supabase/supabase-bank-unmatch.ts',
      'src/server/repositories/accounting-rules.repo.ts',
      'src/views/catalogo/useCatalogoColumns.tsx',
      'src/lib/services/catalogo-csv.service.ts',
      'src/lib/services/catalogo-csv-export.ts',
      'src/views/fiscal-bancos/useInventarioCosto.ts'
    ];
    for (const file of ownedSrcFiles) {
      const content = readText(file);
      expect(content.split('\n').length).toBeLessThanOrEqual(350);
      expect(/:\s*any\b|\bas\s+any\b/.test(content)).toBe(false);
    }
  });
});
