import { readView } from './vistas-codigo';
import './setup-test-db';
import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, createRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Hono } from 'hono';
import {
  createAccountRecord,
  createCompanyRecord,
  createFixedAssetRecord,
  createPolizaTransaction,
  db,
  deleteCompanyRecord,
  generateMonthlyDepreciationPoliza,
  getAccounts,
  getCompanyById,
  getFixedAssetsResponse,
  initDatabase,
  insertParsedCfdiRecord,
  saveTaxParameters,
  setPeriodLock,
  updateAccountRecord
} from '../src/server/db';
import { ensureBaseTables } from '../src/server/db-ddl';
import { ensureOptionalColumnMigrations } from '../src/server/db-migrations';
import { batchImportAccountsCatalog, replaceCompanyCatalogAtomic } from '../src/server/repositories/accounts.repo';
import {
  generateExchangeFluctuationPoliza,
  generateTaxProvisionPoliza
} from '../src/server/repositories/tax-provision.repo';
import { polizasRoutes } from '../src/server/routes/polizas.routes';
import { validateAccountCreatePayload, validateAccountUpdatePayload } from '../src/server/validators';
import { computeFixedAssetWithDepreciation, resolveMesesDepreciadosAlCorte } from '../src/shared/engine/fixed-assets.engine';
import { buildExchangeFluctuationMovements } from '../src/shared/engine/tax-provision-helpers';
import { sumCents, toCents } from '../src/shared/engine/invariants-and-math';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import type { AccountWithBalance, FiscalWorkpaperResponse } from '../src/shared/types';
import { supabase } from '../src/lib/supabase';
import { supabaseCompaniesAndAccounts } from '../src/lib/supabase/supabase-companies-accounts';
import { supabaseFiscalAndAssets } from '../src/lib/supabase/supabase-fiscal-assets';
import { AccountEditorModal } from '../src/views/catalogo/AccountEditorModal';
import {
  buildCreateCatalogoAccountPayload,
  buildUpdateCatalogoAccountPayload
} from '../src/views/catalogo/catalogoAccountPayload';

const ROOT = join(import.meta.dir, '..');
const readText = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const SQL_R28 = readText('supabase/migrations/20261206000001_ronda28_integrity_usd_and_assets.sql');

function fnBody(sql: string, name: string): string {
  const start = sql.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = sql.indexOf('\n$$;', start);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end);
}

function makeSeedAccountsWithBalances(): AccountWithBalance[] {
  return BASE_COMPANY_ACCOUNTS.map((a, idx) => ({
    ...a,
    id: `acc-${idx}-${a.code}`,
    companyId: 'comp_fx_test',
    initialBalance: a.initialBalance ?? 0,
    initialBalanceComputed: a.initialBalance ?? 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: a.initialBalance ?? 0
  }));
}

function makeMockWorkpaper(diffMxn: number, saldoUsd: number): FiscalWorkpaperResponse {
  return {
    company: {
      id: 'comp_fx_test',
      name: 'FX Test SA de CV',
      rfc: 'FXT260101AA1',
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
      companyId: 'comp_fx_test',
      ejercicio: 2026,
      coeficienteUtilidad: 0.2,
      perdidasFiscalesPendientes: 0,
      pagosProvisionalesAnteriores: 0,
      saldoFavorIvaAnterior: 0,
      tipoCambioDofCierre: 20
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
      tipoCambioPromedioRegistro: 19,
      tipoCambioDofCierre: 20,
      valuacionLibrosMxn: saldoUsd * 19,
      valuacionCierreDofMxn: saldoUsd * 20,
      diferenciaCambiariaMxn: diffMxn,
      tipoDiferencia: diffMxn > 0 ? 'UTILIDAD_CAMBIARIA' : 'PERDIDA_CAMBIARIA'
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

describe('Ronda 28 / Ola 2 — SQL Integrity, USD Accounts, Costo Update, Cierre Anual & Asset Dep History', () => {
  const createdCompanyIds: string[] = [];
  let fromSpy: ReturnType<typeof spyOn> | null = null;
  let rpcSpy: ReturnType<typeof spyOn> | null = null;

  initDatabase();

  afterEach(() => {
    fromSpy?.mockRestore();
    fromSpy = null;
    rpcSpy?.mockRestore();
    rpcSpy = null;
  });

  afterAll(() => {
    for (const id of createdCompanyIds) {
      try {
        deleteCompanyRecord(id, 'owner_r28');
        deleteCompanyRecord(id);
      } catch {
        // ignore cleanup errors
      }
    }
  });

  test('1. [SQL Migration] Valida estructura de migración 20261206000001 (DDL, RLS, locks y 3 RPCs)', () => {
    expect(SQL_R28).toContain('ADD COLUMN IF NOT EXISTS override_perdidas_fiscales BOOLEAN NOT NULL DEFAULT FALSE');
    expect(SQL_R28).toContain('CREATE TABLE IF NOT EXISTS public.fixed_asset_depreciation_entries');
    expect(SQL_R28).toContain('UNIQUE (asset_id, ejercicio, periodo)');
    expect(SQL_R28).toContain('ENABLE ROW LEVEL SECURITY');
    expect(SQL_R28).toContain('rls_fixed_asset_depreciation_entries_member_select');
    expect(SQL_R28).toContain('rls_fixed_asset_depreciation_entries_not_suspended');
    expect(SQL_R28).toContain('rls_fixed_asset_depreciation_entries_platform_support_select');
    expect(SQL_R28).toContain('trg_enforce_period_lock_fixed_asset_depreciation_entries');

    const lockBody = fnBody(SQL_R28, 'enforce_period_lock');
    expect(lockBody).toContain("SET search_path = ''");
    expect(lockBody).toContain("IF TG_TABLE_NAME = 'fixed_asset_depreciation_entries'");

    const replaceBody = fnBody(SQL_R28, 'replace_company_catalog_atomic');
    expect(replaceBody).toContain('UPDATE public.accounting_rules r');
    expect(replaceBody).toContain('SET is_active = false');
    expect(replaceBody).toContain('a.is_affectable IS TRUE');
    expect(replaceBody).toContain('r.operation_account_code');
    expect(replaceBody).toContain('r.counter_account_code');

    const upsertBody = fnBody(SQL_R28, 'upsert_poliza_atomic');
    expect(upsertBody).toContain('SELECT p.company_id, p.tipo, p.folio, p.ejercicio, p.periodo');
    expect(upsertBody).toContain('INTO v_existing_company, v_existing_tipo, v_existing_folio, v_existing_ej, v_existing_per');
    expect(upsertBody).toContain('WHERE p.id = v_poliza_id\n  FOR UPDATE');
    expect(upsertBody).not.toContain('SELECT DISTINCT p.id, p.ejercicio, p.periodo');
    expect(upsertBody).toContain('ORDER BY p.id\n        FOR UPDATE');
    expect(upsertBody).toContain('v_folio := v_existing_folio;');

    const delBody = fnBody(SQL_R28, 'delete_poliza_atomic');
    expect(delBody).toContain("SET baja_poliza_id = NULL,\n        estatus = 'ACTIVO',\n        fecha_baja = NULL,\n        precio_venta = NULL");
    expect(delBody).toContain('DELETE FROM public.fixed_asset_depreciation_entries');
    expect(delBody).toContain('meses_depreciados_previos = greatest(0, coalesce(fa.meses_depreciados_previos, 0) - c.cnt)');
  });

  test('2. [SQLite DDL & Migrations] Crea e idempotiza override_perdidas_fiscales y fixed_asset_depreciation_entries', () => {
    const mem = new Database(':memory:');
    ensureBaseTables(mem);
    const tpCols = mem.query('PRAGMA table_info(tax_parameters)').all() as Array<{ name: string }>;
    expect(tpCols.some((c) => c.name === 'override_perdidas_fiscales')).toBe(true);
    const fadeCols = mem.query('PRAGMA table_info(fixed_asset_depreciation_entries)').all() as Array<{ name: string }>;
    expect(fadeCols.map((c) => c.name)).toEqual(
      expect.arrayContaining(['id', 'company_id', 'asset_id', 'ejercicio', 'periodo', 'dep_contable', 'dep_fiscal_actualizada', 'factor_inpc', 'poliza_id'])
    );

    // Simula BD heredada sin override_perdidas_fiscales ni fixed_asset_depreciation_entries
    const legacy = new Database(':memory:');
    legacy.exec(`
      CREATE TABLE companies (id TEXT PRIMARY KEY);
      CREATE TABLE fixed_assets (id TEXT PRIMARY KEY);
      CREATE TABLE tax_parameters (
        company_id TEXT NOT NULL, ejercicio INTEGER NOT NULL, periodo INTEGER NOT NULL DEFAULT 0,
        coeficiente_utilidad REAL NOT NULL DEFAULT 0, perdidas_fiscales_pendientes REAL NOT NULL DEFAULT 0,
        pagos_provisionales_anteriores REAL NOT NULL DEFAULT 0, saldo_favor_iva_anterior REAL NOT NULL DEFAULT 0,
        tipo_cambio_dof_cierre REAL NOT NULL DEFAULT 0, PRIMARY KEY (company_id, ejercicio, periodo)
      );
    `);
    ensureOptionalColumnMigrations(legacy);
    ensureOptionalColumnMigrations(legacy);
    const legacyTpCols = legacy.query('PRAGMA table_info(tax_parameters)').all() as Array<{ name: string }>;
    expect(legacyTpCols.some((c) => c.name === 'override_perdidas_fiscales')).toBe(true);
    const tbl = legacy.query("SELECT name FROM sqlite_master WHERE type='table' AND name='fixed_asset_depreciation_entries'").get();
    expect(tbl).toBeTruthy();
    mem.close();
    legacy.close();
  });

  test('3. [CR-03 + AL-16 Catálogo] Currency MXN/USD en alta/edición, candados, catálogo UI y mutateAsync', async () => {
    const createParsed = validateAccountCreatePayload({
      companyId: 'comp_1',
      code: '102-02-001',
      name: 'Banco USD',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      currency: 'USD'
    });
    expect(createParsed.currency).toBe('USD');
    const updParsed = validateAccountUpdatePayload({
      name: 'Banco USD Editado',
      satGroupCode: '102.02',
      nature: 'DEUDORA',
      type: 'ACTIVO',
      currency: 'MXN',
      initialBalance: 0
    });
    expect(updParsed.currency).toBe('MXN');

    const company = createCompanyRecord({
      name: 'Empresa USD Catalogo',
      rfc: 'EUC260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 10,
      userId: 'owner_r28'
    });
    createdCompanyIds.push(company.id);

    const createdUsd = createAccountRecord({
      companyId: company.id,
      code: '102-02-001',
      name: 'BBVA USD',
      parentCode: '102-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '102.02',
      currency: 'USD',
      initialBalance: 0
    });
    const accAfterCreate = getAccounts(company.id).find((a) => a.id === createdUsd.id)!;
    expect(accAfterCreate.currency).toBe('USD');

    // Sin movimientos ni periodos cerrados: permite cambiar a MXN y volver a USD
    expect(
      updateAccountRecord(createdUsd.id, {
        name: 'BBVA USD',
        satGroupCode: '102.02',
        nature: 'DEUDORA',
        type: 'ACTIVO',
        currency: 'MXN',
        initialBalance: 0
      })
    ).toBe(true);
    expect(getAccounts(company.id).find((a) => a.id === createdUsd.id)?.currency).toBe('MXN');

    updateAccountRecord(createdUsd.id, {
      name: 'BBVA USD',
      satGroupCode: '102.02',
      nature: 'DEUDORA',
      type: 'ACTIVO',
      currency: 'USD',
      initialBalance: 0
    });

    // Con periodo cerrado bloquea cambio de moneda
    setPeriodLock(company.id, 2026, 9, true, 'Cerrado');
    expect(() =>
      updateAccountRecord(createdUsd.id, {
        name: 'BBVA USD',
        satGroupCode: '102.02',
        nature: 'DEUDORA',
        type: 'ACTIVO',
        currency: 'MXN',
        initialBalance: 0
      })
    ).toThrow(/CERRADO|PERIOD_LOCKED/i);
    setPeriodLock(company.id, 2026, 9, false, '');

    // Con movimientos bloquea cambio de moneda
    const accCap = getAccounts(company.id).find((a) => a.code === '301-01-001')!;
    createPolizaTransaction({
      companyId: company.id,
      ejercicio: 2026,
      periodo: 10,
      tipo: 'DIARIO',
      fecha: '2026-10-10',
      concepto: 'Aportación USD',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: createdUsd.id, cargo: 1000, abono: 0 },
        { accountId: accCap.id, cargo: 0, abono: 1000 }
      ]
    });
    expect(() =>
      updateAccountRecord(createdUsd.id, {
        name: 'BBVA USD',
        satGroupCode: '102.02',
        nature: 'DEUDORA',
        type: 'ACTIVO',
        currency: 'MXN',
        initialBalance: 0
      })
    ).toThrow(/movimientos/i);

    // batchImport & replaceCompanyCatalogAtomic soportan currency USD
    const compFresh = createCompanyRecord({
      name: 'Empresa Replace USD',
      rfc: 'ERU260101AA2',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 10,
      userId: 'owner_r28'
    });
    createdCompanyIds.push(compFresh.id);
    replaceCompanyCatalogAtomic(compFresh.id, [
      { code: '100-00-000', name: 'ACTIVO', type: 'ACTIVO', nature: 'DEUDORA', level: 1, isAffectable: false, satGroupCode: '100' },
      { code: '102-00-000', name: 'BANCOS', parentCode: '100-00-000', type: 'ACTIVO', nature: 'DEUDORA', level: 2, isAffectable: false, satGroupCode: '102' },
      { code: '102-02-001', name: 'Banco USD', parentCode: '102-00-000', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '102.02', currency: 'USD' }
    ]);
    expect(getAccounts(compFresh.id).find((a) => a.code === '102-02-001')?.currency).toBe('USD');
    batchImportAccountsCatalog(compFresh.id, [
      { code: '102-02-002', name: 'Banco USD 2', parentCode: '102-00-000', currency: 'USD' }
    ]);
    expect(getAccounts(compFresh.id).find((a) => a.code === '102-02-002')?.currency).toBe('USD');

    // Payloads UI + AccountEditorModal locking + AL-16
    const createPayload = buildCreateCatalogoAccountPayload({
      editingAccountId: null, companyId: company.id, code: '102-02-009', name: 'Bank USD',
      parentCode: '102-00-000', type: 'ACTIVO', nature: 'DEUDORA', level: 3,
      isAffectable: true, satGroupCode: '102.02', currency: 'USD', initialBalance: 0
    });
    expect(createPayload.currency).toBe('USD');
    const updatePayload = buildUpdateCatalogoAccountPayload({
      editingAccountId: createdUsd.id, companyId: company.id, code: '102-02-001', name: 'Bank USD',
      parentCode: '102-00-000', type: 'ACTIVO', nature: 'DEUDORA', level: 3,
      isAffectable: true, satGroupCode: '102.02', currency: 'USD', initialBalance: 0
    });
    expect(updatePayload.currency).toBe('USD');

    const accWithMovs: AccountWithBalance = {
      ...accAfterCreate,
      initialBalanceComputed: 0,
      periodCharges: 1000,
      periodCredits: 0,
      finalBalance: 1000
    };
    const modalHtml = renderToStaticMarkup(
      createElement(AccountEditorModal, {
        dialogRef: createRef<HTMLDialogElement>(),
        isOpen: false,
        editingAccountId: accWithMovs.id,
        formError: null,
        parentCode: '102-00-000',
        setParentCode: () => {},
        parentAccounts: [],
        accounts: [accWithMovs],
        code: accWithMovs.code,
        setCode: () => {},
        name: accWithMovs.name,
        setName: () => {},
        satGroupCode: accWithMovs.satGroupCode,
        setSatGroupCode: () => {},
        type: accWithMovs.type,
        setType: () => {},
        nature: accWithMovs.nature,
        setNature: () => {},
        setLevel: () => {},
        currency: 'USD',
        setCurrency: () => {},
        initialBalanceRaw: '0',
        setInitialBalanceRaw: () => {},
        suggestNextCodeForParent: () => '102-02-002',
        onClose: () => {},
        onSave: async () => undefined,
        isSaving: false
      })
    );
    expect(modalHtml).toContain('id="acc-currency" disabled=""');
    expect(modalHtml).toContain('Bloqueada');

    const managerSrc = readText('src/views/catalogo/useCatalogoManager.ts');
    expect(managerSrc).not.toContain('ledgerAccountId');
    expect(managerSrc).toContain('useCatalogoFilters(accounts, activeCompanyId)');
    const viewSrc = readView('src/views/CatalogoCuentasView.tsx','CatalogoPrincipal');
    expect(viewSrc).toContain('saveAccountMutation.mutateAsync().catch(() => undefined)');

    if (supabase) {
      let insertedCurrency = '';
      fromSpy = spyOn(supabase, 'from').mockImplementation((table: string) => {
        const b: Record<string, unknown> = {
          select: () => b,
          eq: () => b,
          order: () => b,
          range: async () => ({ data: [], error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
          insert: (row: Record<string, unknown>) => {
            if (table === 'accounts') insertedCurrency = String(row.currency ?? '');
            return Promise.resolve({ error: null });
          }
        };
        return b as never;
      });
      await supabaseCompaniesAndAccounts.createAccount({
        companyId: 'comp_sb',
        code: '102-02-001',
        name: 'Cuenta USD Cloud',
        parentCode: null,
        type: 'ACTIVO',
        nature: 'DEUDORA',
        level: 3,
        isAffectable: true,
        satGroupCode: '102.02',
        currency: 'USD',
        initialBalance: 0
      });
      expect(insertedCurrency).toBe('USD');
    }
  });

  test('4. [CR-05 + AL-14] InventarioCosto usa updatePoliza con fallback, close-year respeta año/current_year y 4 jobs emiten systemJobKey', async () => {
    const invSrc = readText('src/views/fiscal-bancos/useInventarioCosto.ts');
    expect(invSrc).toContain('inventoryClient.saveInventoryPeriodWithPoliza(');
    expect(invSrc).toContain('previousPolizaId: data?.polizaId ?? null');
    const supaInvSrc = readText('src/lib/supabase/supabase-inventory.ts');
    expect(supaInvSrc).toContain('save_inventory_period_with_poliza_atomic');

    const company = createCompanyRecord({
      name: 'Empresa Jobs y Cierre SA',
      rfc: 'EJC260101AA3',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 10,
      userId: 'owner_r28'
    });
    createdCompanyIds.push(company.id);

    const accounts = getAccounts(company.id);
    const accIng = accounts.find((a) => a.code === '401-01-001')!;
    const accCli = accounts.find((a) => a.code === '105-01-001')!;
    // Ingreso en 2025 para close-year explícito de 2025 mientras currentYear=2026
    createPolizaTransaction({
      companyId: company.id,
      ejercicio: 2025,
      periodo: 12,
      tipo: 'INGRESO',
      fecha: '2025-12-15',
      concepto: 'Venta dic 2025',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: accCli.id, cargo: 10000, abono: 0 },
        { accountId: accIng.id, cargo: 0, abono: 10000 }
      ]
    });

    const app = new Hono().basePath('/api');
    app.route('/', polizasRoutes);

    const badYearRes = await app.request('/api/polizas/close-year', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'owner_r28' },
      body: JSON.stringify({ companyId: company.id, year: 1999 })
    });
    expect(badYearRes.status).toBe(400);

    const closeRes = await app.request('/api/polizas/close-year', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': 'owner_r28' },
      body: JSON.stringify({ companyId: company.id, year: 2025, switchToPeriod13: true })
    });
    expect(closeRes.status).toBe(200);
    const closeJson = (await closeRes.json()) as { closed: boolean; polizaId: string };
    expect(closeJson.closed).toBe(true);
    const cierreRow = db
      .query('SELECT ejercicio, periodo, system_job_key FROM polizas WHERE id = ?')
      .get(closeJson.polizaId) as { ejercicio: number; periodo: number; system_job_key: string } | null;
    expect(cierreRow).toEqual({ ejercicio: 2025, periodo: 13, system_job_key: 'CIERRE_ANUAL:2025' });
    const updatedCompany = getCompanyById(company.id, 'owner_r28');
    expect(updatedCompany?.currentYear).toBe(2025);
    expect(updatedCompany?.currentPeriod).toBe(13);

    // Restablecer año/periodo y probar otros 3 jobs con system_job_key determinista (empresa sin userId para repos directos)
    const jobCompany = createCompanyRecord({
      name: 'Empresa Jobs Directos SA',
      rfc: 'EJD260101AA9',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 10
    });
    createdCompanyIds.push(jobCompany.id);
    const jobAccounts = getAccounts(jobCompany.id);
    const jobAccIng = jobAccounts.find((a) => a.code === '401-01-001')!;
    const jobAccUsdCli = createAccountRecord({
      companyId: jobCompany.id,
      code: '105-02-001',
      name: 'Clientes USD',
      parentCode: '105-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '105.02',
      currency: 'USD',
      initialBalance: 0
    });
    const jobAccUsdBank = createAccountRecord({
      companyId: jobCompany.id,
      code: '102-02-001',
      name: 'Bancos USD',
      parentCode: '102-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '102.02',
      currency: 'USD',
      initialBalance: 0
    });

    saveTaxParameters(jobCompany.id, 2026, {
      periodo: 10,
      coeficienteUtilidad: 0.25,
      tipoCambioDofCierre: 20
    });
    insertParsedCfdiRecord(jobCompany, {
      uuid: 'AAAA1111-2222-3333-4444-555566667777',
      serie: 'F',
      folio: '1',
      fecha: '2026-10-05',
      tipoComprobante: 'I',
      emisorRfc: jobCompany.rfc,
      emisorNombre: jobCompany.name,
      receptorRfc: 'CLI010101AA1',
      receptorNombre: 'Cliente Extranjero',
      conceptoPrincipal: 'Servicio USD',
      claveProdServ: '80111600',
      moneda: 'USD',
      tipoCambio: 19,
      subtotal: 1000,
      descuento: 0,
      ivaTrasladado: 0,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 1000,
      metodoPago: 'PPD',
      formaPago: '99',
      usoCfdi: 'G03',
      uuidRelacionado: null,
      xmlRaw: '<cfdi:Comprobante/>'
    });
    createPolizaTransaction({
      companyId: jobCompany.id,
      ejercicio: 2026,
      periodo: 10,
      tipo: 'DIARIO',
      fecha: '2026-10-05',
      concepto: 'Saldos iniciales USD',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: jobAccUsdCli.id, cargo: 19000, abono: 0 },
        { accountId: jobAccUsdBank.id, cargo: 9500, abono: 0 },
        { accountId: jobAccIng.id, cargo: 0, abono: 28500 }
      ]
    });

    const provPol = generateTaxProvisionPoliza(jobCompany.id, 2026, 10);
    const fxPol = generateExchangeFluctuationPoliza(jobCompany.id, 2026, 10);
    createFixedAssetRecord(jobCompany.id, {
      codigo: 'AF-R28-1',
      nombre: 'Laptop Pro',
      categoria: 'COMPUTO_30',
      fechaAdquisicion: '2026-01-10',
      montoOriginalInversion: 12000,
      tasaAnualPct: 30,
      mesesDepreciadosPrevios: 0
    });
    const depPol = generateMonthlyDepreciationPoliza(jobCompany.id, 2026, 10);

    const jobKeys = db
      .query('SELECT id, system_job_key FROM polizas WHERE id IN (?, ?, ?)')
      .all(provPol.id, fxPol.id, depPol.id) as Array<{ id: string; system_job_key: string }>;
    const byId = new Map(jobKeys.map((r) => [r.id, r.system_job_key]));
    expect(byId.get(provPol.id)).toBe('TAX_PROVISION:2026-10');
    expect(byId.get(fxPol.id)).toBe('EXCHANGE_FLUCTUATION:2026-10');
    expect(byId.get(depPol.id)).toBe('DEPRECIATION:2026-10');
    // Verifica que la póliza FX no prorratea CFDIs PPD sobre cuentas bancarias 102 USD sin ME
    expect(fxPol.movements.some((m) => m.accountCode === '105-02-001')).toBe(true);
    expect(fxPol.movements.some((m) => m.accountCode === '102-02-001')).toBe(false);
    expect(sumCents(fxPol.movements.map((m) => m.cargo))).toBe(sumCents(fxPol.movements.map((m) => m.abono)));
  });

  test('5. [AL-13 Activos + NIF B-15] Historial fixed_asset_depreciation_entries al corte, borrado y líneas USD separadas', async () => {
    expect(resolveMesesDepreciadosAlCorte(5, 0, 0)).toBe(5);
    expect(resolveMesesDepreciadosAlCorte(7, 1, 2)).toBe(6);

    const comp = createCompanyRecord({
      name: 'Empresa Activos R28',
      rfc: 'EAR260101AA4',
      regimenFiscal: '601',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 3,
      userId: 'owner_r28'
    });
    createdCompanyIds.push(comp.id);

    // Activo nuevo y activo legado con 4 meses previos sin entradas históricas previas
    createFixedAssetRecord(comp.id, {
      codigo: 'AF-HIST-1',
      nombre: 'Equipo Cómputo',
      categoria: 'COMPUTO_30',
      fechaAdquisicion: '2026-01-05',
      montoOriginalInversion: 120000,
      tasaAnualPct: 30,
      mesesDepreciadosPrevios: 0
    });
    createFixedAssetRecord(comp.id, {
      codigo: 'AF-LEG-1',
      nombre: 'Mobiliario Histórico',
      categoria: 'MOBILIARIO_10',
      fechaAdquisicion: '2025-09-01',
      montoOriginalInversion: 24000,
      tasaAnualPct: 10,
      mesesDepreciadosPrevios: 4
    });

    const polFeb = generateMonthlyDepreciationPoliza(comp.id, 2026, 2);
    const polMar = generateMonthlyDepreciationPoliza(comp.id, 2026, 3);

    const febEntries = db
      .query('SELECT * FROM fixed_asset_depreciation_entries WHERE company_id = ? AND poliza_id = ?')
      .all(comp.id, polFeb.id) as Array<{ asset_id: string; dep_contable: number }>;
    expect(febEntries).toHaveLength(2);

    // Al consultar corte Febrero 2026, AF-HIST-1 debe tener 1 mes acumulado (3,000), no 2 (6,000) por Marzo
    const resFeb = getFixedAssetsResponse(comp.id, 2026, 2);
    const histFeb = resFeb.assets.find((a) => a.codigo === 'AF-HIST-1')!;
    expect(histFeb.depreciacionMensualContable).toBe(3000);
    expect(histFeb.depreciacionAcumuladaTotal).toBe(3000);

    // Al consultar corte Marzo 2026, AF-HIST-1 debe tener 2 meses acumulados (6,000)
    const resMar = getFixedAssetsResponse(comp.id, 2026, 3);
    const histMar = resMar.assets.find((a) => a.codigo === 'AF-HIST-1')!;
    expect(histMar.depreciacionAcumuladaTotal).toBe(6000);
    const legMar = resMar.assets.find((a) => a.codigo === 'AF-LEG-1')!;
    // 4 previos + 2 meses (Feb, Mar) = 6 meses * $200 = $1,200
    expect(legMar.depreciacionAcumuladaTotal).toBe(1200);

    // Fallback cuando no hay entradas (activo legacy aislado)
    const legacyDirect = computeFixedAssetWithDepreciation(
      { ...legMar, mesesDepreciadosPrevios: 4 },
      { ejercicio: 2026, periodo: 2 }
    );
    expect(legacyDirect.depreciacionAcumuladaTotal).toBe(1000);

    // Borrar póliza de Marzo vía DELETE /api/polizas/:id limpia sus entradas y revierte meses_depreciados_previos
    const app = new Hono().basePath('/api');
    app.route('/', polizasRoutes);
    const delRes = await app.request(`/api/polizas/${polMar.id}`, {
      method: 'DELETE',
      headers: { 'X-User-Id': 'owner_r28' }
    });
    expect(delRes.status).toBe(200);
    const marEntriesAfter = db
      .query('SELECT * FROM fixed_asset_depreciation_entries WHERE company_id = ? AND poliza_id = ?')
      .all(comp.id, polMar.id);
    expect(marEntriesAfter).toHaveLength(0);
    const histRowAfter = db
      .query('SELECT meses_depreciados_previos FROM fixed_assets WHERE id = ?')
      .get(histFeb.id) as { meses_depreciados_previos: number };
    expect(histRowAfter.meses_depreciados_previos).toBe(1);

    // NIF B-15: líneas separadas con mezcla ACTIVO + PASIVO USD y balance exacto
    const baseAccs = makeSeedAccountsWithBalances();
    const usdBank: AccountWithBalance = {
      id: 'acc_102_usd', companyId: 'comp_fx_test', code: '102-02-001', name: 'Banco USD',
      parentCode: '102-00-000', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true,
      satGroupCode: '102.02', currency: 'USD', initialBalance: 0, initialBalanceComputed: 0,
      periodCharges: 19000, periodCredits: 0, finalBalance: 19000
    };
    const usdCli: AccountWithBalance = {
      id: 'acc_105_usd', companyId: 'comp_fx_test', code: '105-02-001', name: 'Clientes USD',
      parentCode: '105-00-000', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true,
      satGroupCode: '105.02', currency: 'USD', initialBalance: 0, initialBalanceComputed: 0,
      periodCharges: 38000, periodCredits: 0, finalBalance: 38000
    };
    const usdProv: AccountWithBalance = {
      id: 'acc_201_usd', companyId: 'comp_fx_test', code: '201-02-001', name: 'Proveedores USD',
      parentCode: '201-00-000', type: 'PASIVO', nature: 'ACREEDORA', level: 3, isAffectable: true,
      satGroupCode: '201.02', currency: 'USD', initialBalance: 0, initialBalanceComputed: 0,
      periodCharges: 0, periodCredits: 19000, finalBalance: 19000
    };
    const fxMixed = buildExchangeFluctuationMovements(
      makeMockWorkpaper(2000, 2000),
      [...baseAccs, usdBank, usdCli, usdProv]
    );
    expect(fxMixed.movements.some((m) => m.accountCode === '102-02-001')).toBe(false);
    expect(fxMixed.movements.some((m) => m.accountCode === '105-02-001' && m.cargo === 4000)).toBe(true);
    expect(fxMixed.movements.some((m) => m.accountCode === '201-02-001' && m.abono === 2000)).toBe(true);
    const totalCargos = sumCents(fxMixed.movements.map((m) => m.cargo));
    const totalAbonos = sumCents(fxMixed.movements.map((m) => m.abono));
    expect(totalCargos).toBe(totalAbonos);
    expect(toCents(2000)).toBe(
      sumCents(fxMixed.movements.filter((m) => m.accountCode === '702-01-001').map((m) => m.abono)) -
        sumCents(fxMixed.movements.filter((m) => m.accountCode === '701-01-001').map((m) => m.cargo))
    );

    // Supabase getFixedAssets usa fixed_asset_depreciation_entries para corte histórico
    if (supabase) {
      fromSpy = spyOn(supabase, 'from').mockImplementation((table: string) => {
        const b: Record<string, unknown> = {
          select: () => b,
          eq: () => b,
          order: () => b,
          range: async (from = 0) => {
            if (table === 'fixed_assets' && from === 0) {
              return {
                data: [
                  {
                    id: 'fa_sb_1',
                    company_id: 'comp_sb',
                    codigo: 'AF-SB-1',
                    nombre: 'Servidor Cloud',
                    categoria: 'COMPUTO_30',
                    fecha_adquisicion: '2026-01-10',
                    cfdi_uuid: null,
                    monto_original_inversion: 120000,
                    tasa_anual_pct: 30,
                    meses_depreciados_previos: 2,
                    inpc_adquisicion: 132.54,
                    inpc_medio_periodo: 136.82,
                    cuenta_activo_code: '156-01-001',
                    cuenta_dep_acum_code: '171-01-001',
                    cuenta_gasto_dep_code: '601-01-006',
                    estatus: 'ACTIVO',
                    created_at: '2026-01-10'
                  }
                ],
                error: null
              };
            }
            if (table === 'fixed_asset_depreciation_entries' && from === 0) {
              return {
                data: [
                  { asset_id: 'fa_sb_1', ejercicio: 2026, periodo: 2 },
                  { asset_id: 'fa_sb_1', ejercicio: 2026, periodo: 3 }
                ],
                error: null
              };
            }
            return { data: [], error: null };
          },
          then: (res: (v: unknown) => void) => {
            if (table === 'fixed_asset_depreciation_entries') {
              return res({
                data: [
                  { asset_id: 'fa_sb_1', ejercicio: 2026, periodo: 2 },
                  { asset_id: 'fa_sb_1', ejercicio: 2026, periodo: 3 }
                ],
                error: null
              });
            }
            return res({ data: [], error: null });
          }
        };
        return b as never;
      });
      const sbFeb = await supabaseFiscalAndAssets.getFixedAssets('comp_sb', 2026, 2);
      expect(sbFeb.assets[0]?.depreciacionAcumuladaTotal).toBe(3000);
    }
  });

  test('6. [Compuertas] Todos los archivos src/ tocados cumplen <= 350 líneas y 0 any', () => {
    const ownedSrcFiles = [
      'src/server/db-ddl.ts',
      'src/server/db-migrations.ts',
      'src/server/validators.ts',
      'src/server/repositories/accounts.repo.ts',
      'src/server/repositories/accounts-catalog-replace.ts',
      'src/lib/supabase/supabase-companies-accounts.ts',
      'src/views/catalogo/useCatalogoManager.ts',
      'src/views/catalogo/catalogoAccountPayload.ts',
      'src/views/CatalogoCuentasView.tsx',
      'src/views/catalogo/AccountEditorModal.tsx',
      'src/views/fiscal-bancos/useInventarioCosto.ts',
      'src/server/routes/polizas.routes.ts',
      'src/server/repositories/polizas-closing.repo.ts',
      'src/server/repositories/tax-provision.repo.ts',
      'src/server/repositories/fixed-assets.repo.ts',
      'src/server/repositories/fixed-assets-history.repo.ts',
      'src/lib/supabase/supabase-fiscal-assets.ts',
      'src/lib/supabase/supabase-fiscal-assets-dep.ts',
      'src/shared/engine/fixed-assets.engine.ts',
      'src/shared/engine/tax-provision-helpers.ts'
    ];
    for (const file of ownedSrcFiles) {
      const content = readText(file);
      const lineCount = content.split('\n').length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(/:\s*any\b|\bas\s+any\b/.test(content)).toBe(false);
    }
  });
});
