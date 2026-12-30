import { readFiscalPanel } from './fiscal-bancos-codigo';
import './setup-test-db';
import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { readText } from './codigo-proyecto';
import { Hono } from 'hono';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  createCompanyRecord,
  deleteCompanyRecord,
  getCfdiById,
  getTaxParameters,
  initDatabase,
  insertParsedCfdiRecord,
  setPeriodLock
} from '../src/server/db';
import { db } from '../src/server/connection';
import { verifyCfdisSatBatchRepo } from '../src/server/repositories/fiscal.repo';
import { getThirdPartiesByCompany } from '../src/server/repositories/third-parties.repo';
import { fiscalRoutes } from '../src/server/routes/fiscal.routes';
import { supabase } from '../src/lib/supabase';
import { saveThirdPartyWithClient } from '../src/lib/supabase/supabase-fiscal-assets-helpers';
import { supabaseFiscalWorkpaper } from '../src/lib/supabase/supabase-fiscal-workpaper';
import { mapSupabaseTaxParamRow } from '../src/lib/supabase/supabase-fiscal-workpaper-helpers';
import { buildDia17SheetData } from '../src/lib/excel-dia17-sheet';
import { DeliverableDia17Doc } from '../src/views/reportes/deliverables/DeliverableDia17Doc';
import { BASE_ACCOUNTS_ACTIVO } from '../src/shared/catalogs/base-accounts-activo.seed';
import { BASE_ACCOUNTS_PASIVO_CAPITAL } from '../src/shared/catalogs/base-accounts-pasivo-capital.seed';
import { BASE_ACCOUNTS_RESULTADOS } from '../src/shared/catalogs/base-accounts-resultados.seed';
import { buildCfdi40Xml } from '../src/shared/cfdi-xml-builder';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { computeCashBasisFiscalSummary } from '../src/shared/engine/cash-basis-fiscal.engine';
import { buildDiot54BatchLine, resolveDiotDocAmounts } from '../src/shared/engine/diot-txt';
import { computeFiscalWorkpaper } from '../src/shared/engine/fiscal.engine';
import {
  applyInpcFiscalLossesIfUnset,
  buildPersistableTaxParams
} from '../src/shared/engine/fiscal-params-carryforward.helper';
import { buildTaxProvisionMovements } from '../src/shared/engine/tax-provision.engine';
import { creditIva119RetenidoAccount } from '../src/shared/engine/tax-provision-iva119.helper';
import { computeSatAddPillar } from '../src/shared/engine/three-way-tieout.helpers';
import type {
  AccountWithBalance,
  CfdiDocument,
  Company,
  TaxParametersRecord
} from '../src/shared/types';
import { PapelDia17IvaCard } from '../src/views/fiscal-bancos/PapelDia17Cards';
import { PapelDia17ParamsForm } from '../src/views/fiscal-bancos/PapelDia17ParamsForm';
import { PapelDia17SummaryBar } from '../src/views/fiscal-bancos/PapelDia17SummaryBar';
import { PadronFiscalFieldsRow } from '../src/views/fiscal-bancos/PadronFiscalFieldsRow';

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp_r28_o1',
    name: 'R28 Ola 1 Fiscal SA',
    rfc: 'ROF260101AA1',
    regimenFiscal: '601 - General de Ley Personas Morales',
    codigoPostal: '06600',
    maskFormat: '###-##-###',
    currentYear: 2026,
    currentPeriod: 4,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeParams(overrides: Partial<TaxParametersRecord> = {}): TaxParametersRecord {
  return {
    companyId: 'comp_r28_o1',
    ejercicio: 2026,
    periodo: 4,
    coeficienteUtilidad: 0.2,
    perdidasFiscalesPendientes: 0,
    pagosProvisionalesAnteriores: 0,
    saldoFavorIvaAnterior: 0,
    tipoCambioDofCierre: 19.5,
    ptuPagadaEjercicio: 0,
    overridePagosAnteriores: false,
    overrideSaldoFavorIva: false,
    overridePerdidasFiscales: false,
    ivaRetenidoEnteradoMesAnterior: 0,
    overrideIvaRetenidoEnterado: false,
    ...overrides
  };
}

function makeAccounts(
  overridesByCode: Record<string, Partial<AccountWithBalance>> = {}
): AccountWithBalance[] {
  return [...BASE_ACCOUNTS_ACTIVO, ...BASE_ACCOUNTS_PASIVO_CAPITAL, ...BASE_ACCOUNTS_RESULTADOS].map((a) => {
    const ov = overridesByCode[a.code] ?? {};
    return {
      ...a,
      id: `acc_${a.code}`,
      companyId: 'comp_r28_o1',
      initialBalanceComputed: ov.initialBalanceComputed ?? a.initialBalance,
      periodCharges: ov.periodCharges ?? 0,
      periodCredits: ov.periodCredits ?? 0,
      finalBalance: ov.finalBalance ?? a.initialBalance,
      ...ov
    };
  });
}

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: `cfdi_${Math.random().toString(36).slice(2, 8)}`,
    companyId: 'comp_r28_o1',
    uuid: '11111111-1111-4111-8111-111111111111',
    fecha: '2026-04-10',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'PROV010101AA1',
    emisorNombre: 'Proveedor Test SA',
    receptorRfc: 'ROF260101AA1',
    receptorNombre: 'R28 Ola 1 Fiscal SA',
    conceptoPrincipal: 'Servicios profesionales',
    claveProdServ: '80101500',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 10000,
    descuento: 0,
    ivaTrasladado: 1600,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 11600,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    uuidRelacionado: null,
    statusSat: 'VIGENTE',
    polizaId: 'pol_1',
    xmlRaw: '',
    ...overrides
  };
}

describe('Ronda 28 / Ola 1 — Fiscal IVA/DIOT, Art. 5-IV/V, Tie-out y UI Día 17', () => {
  const createdCompanyIds: string[] = [];
  let fetchSpy: ReturnType<typeof spyOn> | null = null;
  let rpcSpy: ReturnType<typeof spyOn> | null = null;
  let fromSpy: ReturnType<typeof spyOn> | null = null;

  initDatabase();

  afterEach(() => {
    fetchSpy?.mockRestore();
    fetchSpy = null;
    rpcSpy?.mockRestore();
    fromSpy?.mockRestore();
    fromSpy = null;
  });

  afterAll(() => {
    for (const id of createdCompanyIds) {
      try {
        deleteCompanyRecord(id);
      } catch {
        // ignore cleanup error
      }
    }
  });

  test('CR-01: tax-provision separa 118 y 119-01-002 (cargo y saldo a favor) con tope contable vía creditIva119RetenidoAccount', () => {
    const baseWp = computeFiscalWorkpaper({
      company: makeCompany(),
      ejercicio: 2026,
      periodo: 4,
      parameters: makeParams({ verifiedIva: { 4: { credit: 60000, expense: 0 } } }),
      ingresosPeriodo: 10000,
      ingresosAcumuladosEjercicio: 10000,
      deduccionesAutorizadasPeriodo: 5000,
      ivaTrasladadoCobrado: 3200,
      ivaAcreditablePagado: 1200,
      isrRetenidoPorPagar: 0,
      ivaRetenidoPorPagar: 0,
      isrRetenidoFavorPeriodo: 0,
      usdCfdis: [],
      ivaBreakdown: {
        base16: 20000,
        base8: 0,
        base0: 0,
        baseExento: 0,
        iepsAcreditable: 0,
        prorationFactor: 0.75,
        ivaAcreditableSinProrrateo: 1600,
        ivaAcreditableProrrateado: 1200
      }
    });
    baseWp.art5IvaBreakdown = {
      ivaAcreditableIntacto: 0,
      ivaAcreditableMixtoSinProrrateo: 1600,
      ivaAcreditableMixtoProrrateado: 1200,
      ivaExentoNoAcreditable: 100
    };

    // Rama A CARGO: 208=3200, 118=1200, 119-01-002=600 (800 * 0.75 prorrateado CR-02!), no acred = (1600-1200)+100 = 500
    expect(baseWp.ivaDefinitivo.ivaRetenidoEnteradoMesAnterior).toBe(600);
    expect(baseWp.ivaDefinitivo.ivaAcreditablePagado).toBe(1800);
    expect(baseWp.ivaDefinitivo.ivaNetoAPagar).toBe(1400);

    const accountsCargo = makeAccounts({
      '118-01-001': { finalBalance: 1700, periodCharges: 1700 },
      '119-01-002': { finalBalance: 600, periodCharges: 600 }
    });
    const movsCargo = buildTaxProvisionMovements(baseWp, accountsCargo, 4, 2026);
    const abono118 = movsCargo
      .filter((m) => m.accountCode === '118-01-001' && m.concepto.includes('Acreditamiento'))
      .reduce((s, m) => s + m.abono, 0);
    const abono119 = movsCargo
      .filter((m) => m.accountCode === '119-01-002')
      .reduce((s, m) => s + m.abono, 0);
    const cargo601 = movsCargo
      .filter((m) => m.accountCode === '601-01-012')
      .reduce((s, m) => s + m.cargo, 0);
    const abono213 = movsCargo
      .filter((m) => m.accountCode === '213-01-001')
      .reduce((s, m) => s + m.abono, 0);

    expect(abono118).toBe(1200);
    expect(abono119).toBe(600);
    expect(cargo601).toBe(500);
    expect(abono213).toBe(1400);
    const sumCargo = movsCargo.reduce((s, m) => s + m.cargo, 0);
    const sumAbono = movsCargo.reduce((s, m) => s + m.abono, 0);
    expect(Math.abs(sumCargo - sumAbono)).toBeLessThan(0.01);

    // Rama SALDO A FAVOR + tope contable 119-01-002 (saldo 400 < 800 enterado)
    const wpFavor = computeFiscalWorkpaper({
      company: makeCompany(),
      ejercicio: 2026,
      periodo: 4,
      parameters: makeParams({ verifiedIva: { 4: { credit: 40000, expense: 0 } } }),
      ingresosPeriodo: 0,
      ingresosAcumuladosEjercicio: 0,
      deduccionesAutorizadasPeriodo: 0,
      ivaTrasladadoCobrado: 500,
      ivaAcreditablePagado: 1000,
      isrRetenidoPorPagar: 0,
      ivaRetenidoPorPagar: 0,
      isrRetenidoFavorPeriodo: 0,
      usdCfdis: []
    });
    const accountsCap119 = makeAccounts({
      '118-01-001': { finalBalance: 1000, periodCharges: 1000 },
      '119-01-002': { finalBalance: 400, periodCharges: 400 }
    });
    const movsFavor = buildTaxProvisionMovements(wpFavor, accountsCap119, 4, 2026);
    const abono119Favor = movsFavor
      .filter((m) => m.accountCode === '119-01-002')
      .reduce((s, m) => s + m.abono, 0);
    const cargo113Favor = movsFavor
      .filter((m) => m.accountCode === '113-01-001')
      .reduce((s, m) => s + m.cargo, 0);
    expect(abono119Favor).toBe(400);
    expect(cargo113Favor).toBe(900); // 1000 + 400 - 500
    expect(Math.abs(movsFavor.reduce((s, m) => s + m.cargo, 0) - movsFavor.reduce((s, m) => s + m.abono, 0))).toBeLessThan(0.01);

    // Direct helper check
    const helperMovs: ReturnType<typeof buildTaxProvisionMovements> = [];
    expect(() => creditIva119RetenidoAccount(helperMovs, accountsCap119, 80000, 'IVA-M4')).toThrow('Saldo insuficiente');
    expect(helperMovs).toHaveLength(0);
    const credited = creditIva119RetenidoAccount(helperMovs, accountsCap119, 40000, 'IVA-M4');
    expect(credited).toBe(40000);
    expect(helperMovs[0]?.accountCode).toBe('119-01-002');
    expect(helperMovs[0]?.abono).toBe(400);
  });

  test('CR-02: UI, PDF y Excel respetan la aplicación aprobada sin prorratear por segunda vez', () => {
    const bd = {
      base16: 10000,
      base8: 0,
      base0: 0,
      baseExento: 10000,
      iepsAcreditable: 0,
      prorationFactor: 0.5,
      ivaAcreditableSinProrrateo: 0,
      ivaAcreditableProrrateado: 0
    };
    const wpAuto = computeFiscalWorkpaper({
      company: makeCompany(),
      ejercicio: 2026,
      periodo: 4,
      parameters: makeParams({ verifiedIva: { 4: { credit: 50000, expense: 50000 } } }),
      ingresosPeriodo: 20000,
      ingresosAcumuladosEjercicio: 20000,
      deduccionesAutorizadasPeriodo: 0,
      ivaTrasladadoCobrado: 1600,
      ivaAcreditablePagado: 0,
      isrRetenidoPorPagar: 0,
      ivaRetenidoPorPagar: 0,
      isrRetenidoFavorPeriodo: 0,
      usdCfdis: [],
      ivaBreakdown: bd
    });
    expect(wpAuto.ivaDefinitivo.ivaRetenidoEnteradoMesAnterior).toBe(500);
    expect(wpAuto.ivaDefinitivo.ivaAcreditablePagado).toBe(500);

    const wpOverride = computeFiscalWorkpaper({
      company: makeCompany(),
      ejercicio: 2026,
      periodo: 4,
      parameters: makeParams({ ivaRetenidoEnteradoMesAnterior: 3500, overrideIvaRetenidoEnterado: true, verifiedIva: { 4: { credit: 100000, expense: 0 } } }),
      ingresosPeriodo: 20000,
      ingresosAcumuladosEjercicio: 20000,
      deduccionesAutorizadasPeriodo: 0,
      ivaTrasladadoCobrado: 1600,
      ivaAcreditablePagado: 0,
      isrRetenidoPorPagar: 0,
      ivaRetenidoPorPagar: 0,
      isrRetenidoFavorPeriodo: 0,
      usdCfdis: [],
      ivaBreakdown: bd
    });
    expect(wpOverride.ivaDefinitivo.ivaRetenidoEnteradoMesAnterior).toBe(1000);
    expect(wpOverride.ivaDefinitivo.ivaAcreditablePagado).toBe(1000);

    wpOverride.art5IvaBreakdown = {
      ivaAcreditableIntacto: 300,
      ivaAcreditableMixtoSinProrrateo: 400,
      ivaAcreditableMixtoProrrateado: 200,
      ivaExentoNoAcreditable: 150
    };

    const formHtml = renderToStaticMarkup(
      React.createElement(PapelDia17ParamsForm, {
        isResico: false,
        isResicoPf: false,
        isPfGeneral: false,
        isWriteLocked: false,
        lockTitle: '',
        draftParams: {
          coefUtilidad: '0.2',
          perdidasAmortizar: '0',
          pagosPrevios: '0',
          ptuPagadaEjercicio: '0',
          ivaSaldoFavor: '0',
          ivaRetEnteradoAnt: '1000',
          tcCierreUsd: '19.5'
        },
        updateDraftField: () => undefined,
        normalizeDraftField: () => undefined,
        hasUnsavedParams: false,
        isSaving: false,
        onSave: () => undefined,
        onReset: () => undefined
      })
    );
    expect(formHtml).toContain('sin efecto fiscal');
    expect(formHtml).not.toContain('dia17-iva-ret-enterado');

    const cardHtml = renderToStaticMarkup(React.createElement(PapelDia17IvaCard, { workpaper: wpOverride }));
    expect(cardHtml).toContain('Incluye IVA retenido con aplicación aprobada (Art. 5-IV)');
    expect(cardHtml).toContain('IVA 100% Gravado (Intacto Art. 5-V)');
    expect(cardHtml).toContain('IVA Mixto Prorrateado');
    expect(cardHtml).toContain('IVA Exento No Acreditable');

    const docHtml = renderToStaticMarkup(
      React.createElement(DeliverableDia17Doc, {
        company: makeCompany(),
        year: 2026,
        period: 4,
        mesNombre: 'Abril',
        firmName: 'Despacho Demo',
        issuanceDate: '2026-05-15',
        fechaVencimientoDia17: '2026-05-17',
        fiscalData: wpOverride,
        isrSaldoNoAplicado: 0,
        auditorName: 'CPC Demo',
        auditorCedula: '123456',
        legalRepName: 'Rep Demo',
        legalRepTitle: 'Director'
      })
    );
    expect(docHtml).toContain('IVA retenido con aplicación aprobada (Art. 5-IV LIVA)');

    const sheet = buildDia17SheetData(wpOverride, makeCompany(), 2026, 4, 'Abril');
    expect(
      sheet.some((row) =>
        row.some((c) => {
          const val = c && typeof c === 'object' && 'value' in c ? c.value : null;
          return typeof val === 'string' && val.includes('IVA retenido con aplicación aprobada');
        })
      )
    ).toBe(true);
  });

  test('AL-03: overridePerdidasFiscales permite actualizar pérdidas con INPC de junio en P07-P12 aunque se guardaran parámetros en P01-P06', async () => {
    const losses = [{ lossYear: 2024, remainingAmount: 100000, inpcFirstUpdateMonth: null, inpcLastApplied: null }];
    const p1Saved = buildPersistableTaxParams({
      companyId: 'comp_r28_o1',
      ejercicio: 2026,
      targetPeriod: 1,
      input: { coeficienteUtilidad: 0.25, perdidasFiscalesPendientes: 103000, overridePerdidasFiscales: false },
      autoCarried: makeParams({ periodo: 1 })
    });
    expect(p1Saved.overridePerdidasFiscales).toBe(false);

    // En P07, aunque perdidasFiscalesPendientes venga en 103000 desde P01-P06, al no tener override, aplica INPC de junio 2026
    const customInpc = [
      { year: 2024, month: 12, inpcValue: 130.0 },
      { year: 2025, month: 12, inpcValue: 133.9 },
      { year: 2026, month: 6, inpcValue: 137.8 }
    ];
    const p7Auto = applyInpcFiscalLossesIfUnset({ ...p1Saved, periodo: 7 }, losses, 2026, 7, customInpc);
    expect(p7Auto.perdidasFiscalesPendientes).toBeGreaterThan(105000);

    // Si el usuario hace override manual en P07, se respeta el monto manual
    const p7Override = buildPersistableTaxParams({
      companyId: 'comp_r28_o1',
      ejercicio: 2026,
      targetPeriod: 7,
      input: { perdidasFiscalesPendientes: 80000 },
      autoCarried: p7Auto
    });
    expect(p7Override.overridePerdidasFiscales).toBe(true);
    expect(applyInpcFiscalLossesIfUnset(p7Override, losses, 2026, 7, customInpc).perdidasFiscalesPendientes).toBe(80000);

    // Supabase fallback graceful cuando override_perdidas_fiscales aún no existe en BD
    const legacyRow = mapSupabaseTaxParamRow('comp_r28_o1', 2026, 7, { coeficiente_utilidad: 0.2 });
    expect(legacyRow.overridePerdidasFiscales).toBe(false);
    expect(mapSupabaseTaxParamRow('legacy', 2026, 1, { perdidas_fiscales_pendientes: 50 })
      .overridePerdidasFiscales).toBe(false);

    // En bases SQLite sin la columna, un saldo positivo al centavo sí indica captura manual.
    db.exec(`CREATE TEMP VIEW tax_parameters AS
      SELECT 'legacy' company_id, 2026 ejercicio, 1 periodo, 50 perdidas_fiscales_pendientes
      UNION ALL SELECT 'fraction', 2026, 1, 0.004`);
    try {
      expect(getTaxParameters('legacy', 2026, 1).overridePerdidasFiscales).toBe(true);
      expect(getTaxParameters('fraction', 2026, 1).overridePerdidasFiscales).toBe(false);
    } finally {
      db.exec('DROP VIEW temp.tax_parameters');
    }

    if (supabase) {
      const upsertPayloads: Array<Record<string, unknown>> = [];
      rpcSpy = spyOn(supabase, 'rpc').mockImplementation((async () => ({ data:{},error:null })) as never);
      fromSpy = spyOn(supabase, 'from').mockImplementation(((table: string) => {
        if (table === 'period_locks') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) })
                })
              })
            })
          };
        }
        if (table === 'tax_parameters') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  lte: () => ({
                    order: async () => ({ data: [], error: null })
                  })
                })
              })
            }),
            upsert: async (row: Record<string, unknown>) => {
              upsertPayloads.push(row);
              if ('override_perdidas_fiscales' in row) {
                return { error: { message: 'column "override_perdidas_fiscales" of relation "tax_parameters" does not exist' } };
              }
              return { error: null };
            }
          };
        }
        if (table === 'companies') {
          return {
            select: () => ({ order: async () => ({ data: [], error: null }) })
          };
        }
        return {
          select: () => ({ eq: () => ({ order: async () => ({ data: [], error: null }) }) })
        };
      }) as never);

      await supabaseFiscalWorkpaper.saveTaxParameters({
        companyId: 'comp_r28_o1',
        ejercicio: 2026,
        periodo: 1,
        coeficienteUtilidad: 0.22,
        overridePerdidasFiscales: true
      });
      expect(upsertPayloads.length).toBe(2);
      expect('override_perdidas_fiscales' in upsertPayloads[0]!).toBe(true);
      expect('override_perdidas_fiscales' in upsertPayloads[1]!).toBe(false);
    }
  });

  test('AL-02 & rutas extraídas fiscal-params-tp: POST /third-parties persiste art5IvaClassification y PUT /fiscal-workpaper/parameters persiste overrides', async () => {
    const comp = createCompanyRecord({
      name: 'R28 Rutas Fiscal SA',
      rfc: 'RRF260101AA1',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 4,
      userId: 'owner_r28_rutas'
    });
    createdCompanyIds.push(comp.id);

    const app = new Hono();
    app.route('/api', fiscalRoutes);

    const tpRes = await app.request('/api/third-parties', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'owner_r28_rutas' },
      body: JSON.stringify({
        companyId: comp.id,
        rfc: 'PRV260101BB1',
        nombre: 'Proveedor Art 5 SA',
        rol: 'PROVEEDOR',
        tipoTerceroDiot: '04',
        tipoOperacionDiot: '85',
        tasaIvaDefault: 16,
        art5IvaClassification: 'EXENTO'
      })
    });
    expect(tpRes.status).toBe(200);
    const tpJson = (await tpRes.json()) as { art5IvaClassification?: string };
    expect(tpJson.art5IvaClassification).toBe('EXENTO');
    expect(getThirdPartiesByCompany(comp.id).find((t) => t.rfc === 'PRV260101BB1')?.art5IvaClassification).toBe('EXENTO');

    // Clear with null
    const tpClearRes = await app.request('/api/third-parties', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'owner_r28_rutas' },
      body: JSON.stringify({
        companyId: comp.id,
        rfc: 'PRV260101BB1',
        nombre: 'Proveedor Art 5 SA',
        rol: 'PROVEEDOR',
        tipoTerceroDiot: '04',
        tipoOperacionDiot: '85',
        tasaIvaDefault: 16,
        art5IvaClassification: null
      })
    });
    expect(tpClearRes.status).toBe(200);
    expect(getThirdPartiesByCompany(comp.id).find((t) => t.rfc === 'PRV260101BB1')?.art5IvaClassification).toBeUndefined();

    // PUT /fiscal-workpaper/parameters
    const putParamsRes = await app.request('/api/fiscal-workpaper/parameters', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'owner_r28_rutas' },
      body: JSON.stringify({
        companyId: comp.id,
        ejercicio: 2026,
        periodo: 4,
        coeficienteUtilidad: 0.18,
        ivaRetenidoEnteradoMesAnterior: 750,
        overrideIvaRetenidoEnterado: true,
        overridePerdidasFiscales: true
      })
    });
    expect(putParamsRes.status).toBe(200);
    const putJson = (await putParamsRes.json()) as TaxParametersRecord;
    expect(putJson.ivaRetenidoEnteradoMesAnterior).toBe(0);
    expect(putJson.overrideIvaRetenidoEnterado).toBe(false);
    expect(getTaxParameters(comp.id, 2026, 4).ivaRetenidoEnteradoMesAnterior).toBe(0);

    // Supabase saveThirdPartyWithClient persists art5_iva_classification
    let savedSupaRow: Record<string, unknown> = {};
    const mockClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              neq: () => ({ limit: async () => ({ data: [], error: null }) }),
              limit: async () => ({ data: [], error: null })
            })
          })
        }),
        insert: (row: Record<string, unknown>) => {
          savedSupaRow = row;
          return {
            select: () => ({
              single: async () => ({ data: row, error: null })
            })
          };
        }
      })
    };
    const supaTp = await saveThirdPartyWithClient(mockClient as never, {
      companyId: comp.id,
      rfc: 'PRV260101CC2',
      nombre: 'Proveedor Supa',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-002',
      cuentaContrapartidaCode: '201-01-001',
      tipoTerceroDiot: '04',
      tipoOperacionDiot: '85',
      tasaIvaDefault: 16,
      estatus69B: 'LIMPIO',
      art5IvaClassification: 'GRAVADO'
    });
    expect(savedSupaRow['art5_iva_classification']).toBe('GRAVADO');
    expect(supaTp.art5IvaClassification).toBe('GRAVADO');

    // UI PadronFiscalFieldsRow renders selector Art. 5-V
    const padronRowHtml = renderToStaticMarkup(
      React.createElement(PadronFiscalFieldsRow, {
        isReadOnly: false,
        tpIvaRate: 16,
        setTpIvaRate: () => undefined,
        tpRegionFronteriza: 'NORTE',
        setTpRegionFronteriza: () => undefined,
        tpDeductiblePct: 100,
        setTpDeductiblePct: () => undefined,
        tpArt5Classification: 'MIXTO',
        setTpArt5Classification: () => undefined
      })
    );
    expect(padronRowHtml).toContain('tp-art5-iva');
    expect(padronRowHtml).toContain('MIXTO');
  });

  test('AL-01: three-way-tieout suma baseNoObjeto y descuenta ivaRetenido antes de dedFactor en RECIBIDO', () => {
    const docEmitidoNoObj = makeCfdi({
      direction: 'EMITIDO',
      emisorRfc: 'ROF260101AA1',
      receptorRfc: 'CLI010101AA1',
      subtotal: 1000,
      ivaTrasladado: 0,
      total: 1000,
      taxBreakdown: {
        base16: 0,
        iva16: 0,
        base8: 0,
        iva8: 0,
        base0: 0,
        baseExento: 0,
        baseNoObjeto: 1000,
        ieps: 0,
        objetoImp: '01'
      }
    });
    const docRecibidoRet = makeCfdi({
      direction: 'RECIBIDO',
      subtotal: 10000,
      ivaTrasladado: 1600,
      ivaRetenido: 1066.67,
      total: 10533.33,
      deductiblePct: 50,
      taxBreakdown: {
        base16: 10000,
        iva16: 1600,
        base8: 0,
        iva8: 0,
        base0: 0,
        baseExento: 0,
        ieps: 0
      }
    });

    const sat = computeSatAddPillar([docEmitidoNoObj, docRecibidoRet], 2026, 4);
    expect(sat.ingCents).toBe(100000);
    // (1600 - 1066.67) * 0.50 = 266.665 -> 26667 cents
    expect(sat.ivaAcredCents).toBe(26667);
  });

  test("AL-04: objetoImp '04' clasifica como baseExento (DIOT Campo 50 y denominador Art. 5-V) y solo '01' va a baseNoObjeto / Campo 52", () => {
    const docEmitido04 = makeCfdi({
      direction: 'EMITIDO',
      emisorRfc: 'ROF260101AA1',
      receptorRfc: 'CLI010101AA1',
      subtotal: 5000,
      ivaTrasladado: 0,
      total: 5000,
      conceptoPrincipal: 'Servicio no causante 04',
      taxBreakdown: {
        base16: 0,
        iva16: 0,
        base8: 0,
        iva8: 0,
        base0: 0,
        baseExento: 0,
        baseNoObjeto: 5000,
        ieps: 0,
        objetoImp: '04'
      }
    });
    const docEmitido16 = makeCfdi({
      direction: 'EMITIDO',
      emisorRfc: 'ROF260101AA1',
      receptorRfc: 'CLI010101AA2',
      subtotal: 5000,
      ivaTrasladado: 800,
      total: 5800
    });
    const cash = computeCashBasisFiscalSummary({
      company: makeCompany({ regimenFiscal: '626', rfc: 'ROF260101AA1' }),
      ejercicio: 2026,
      periodo: 4,
      cfdis: [docEmitido16, docEmitido04]
    });
    expect(cash.ivaBreakdown.baseExento).toBe(5000);
    expect(cash.ivaBreakdown.baseNoObjeto ?? 0).toBe(0);
    expect(cash.ivaBreakdown.prorationFactor).toBe(0.5);

    const docRec04 = makeCfdi({
      direction: 'RECIBIDO',
      subtotal: 2000,
      ivaTrasladado: 0,
      total: 2000,
      conceptoPrincipal: 'Concepto 04',
      taxBreakdown: {
        base16: 0,
        iva16: 0,
        base8: 0,
        iva8: 0,
        base0: 0,
        baseExento: 0,
        baseNoObjeto: 2000,
        ieps: 0,
        objetoImp: '04'
      }
    });
    const docRec01 = makeCfdi({
      direction: 'RECIBIDO',
      subtotal: 3000,
      ivaTrasladado: 0,
      total: 3000,
      conceptoPrincipal: 'Concepto 01',
      taxBreakdown: {
        base16: 0,
        iva16: 0,
        base8: 0,
        iva8: 0,
        base0: 0,
        baseExento: 0,
        baseNoObjeto: 3000,
        ieps: 0,
        objetoImp: '01'
      }
    });

    const amt04 = resolveDiotDocAmounts(docRec04);
    expect(amt04.baseExenta).toBe(2000);
    expect(amt04.actosNoObjeto).toBe(0);
    const cols04 = buildDiot54BatchLine({
      rfc: 'PROV010101AA1',
      nombre: 'Proveedor 04',
      tipoTercero: '04',
      tipoOperacion: '85',
      actosPagados16: 0,
      actosExentos: amt04.baseExenta,
      actosNoObjeto: amt04.actosNoObjeto,
      ivaAcreditable16: 0,
      ivaRetenido: 0
    }).split('|');
    expect(cols04[49]).toBe('2000'); // Campo 50 (1-indexed)
    expect(cols04[51]).toBe('');     // Campo 52 (1-indexed)

    const amt01 = resolveDiotDocAmounts(docRec01);
    expect(amt01.actosNoObjeto).toBe(3000);
    expect(amt01.baseExenta).toBe(0);
    const cols01 = buildDiot54BatchLine({
      rfc: 'PROV010101AA2',
      nombre: 'Proveedor 01',
      tipoTercero: '04',
      tipoOperacion: '85',
      actosPagados16: 0,
      actosExentos: amt01.baseExenta,
      actosNoObjeto: amt01.actosNoObjeto,
      ivaAcreditable16: 0,
      ivaRetenido: 0
    }).split('|');
    expect(cols01[49]).toBe('');
    expect(cols01[51]).toBe('3000');
  });

  test('AL-05: PapelDia17SummaryBar suma enteros Art. 20 CFF por contribución (con y sin retencionesDesglose)', () => {
    const htmlWithDesglose = renderToStaticMarkup(
      React.createElement(PapelDia17SummaryBar, {
        cap: {
          isrProvisionalAPagar: 100.4,
          ivaDefinitivoAPagar: 200.4,
          retencionesIsrPorEnterar: 50.4,
          retencionesIvaPorEnterar: 50.4,
          totalEstimadoDia17: 401.6
        },
        retencionesDesglose: [
          { code: '216-01-001', satGroupCode: '216.01', name: 'ISR Retenido', tipo: 'ISR', amount: 50.4 },
          { code: '216-01-002', satGroupCode: '216.10', name: 'IVA Retenido', tipo: 'IVA', amount: 50.4 }
        ]
      })
    );
    // 100 + 200 + (50 + 50) = 400 (en vez de roundArt20Cff(401.6) = 402)
    expect(htmlWithDesglose).toContain('Copiar Total Línea de Captura entero Art. 20 CFF: 400');

    const htmlFallback = renderToStaticMarkup(
      React.createElement(PapelDia17SummaryBar, {
        cap: {
          isrProvisionalAPagar: 100.4,
          ivaDefinitivoAPagar: 200.4,
          retencionesIsrPorEnterar: 50.4,
          retencionesIvaPorEnterar: 50.4,
          totalEstimadoDia17: 401.6
        }
      })
    );
    expect(htmlFallback).toContain('Copiar Total Línea de Captura entero Art. 20 CFF: 400');
  });

  test('AL-06 & AL-16: PapelDia17Tab muestra alerta CFDIs pagados sin póliza y bloquea edición a AUXILIAR', () => {
    const tabSrc = readFiscalPanel('PapelDia17Tab');
    expect(tabSrc).toContain('unpostedPaidCfdisCount > 0');
    expect(tabSrc).toContain('AlertBanner tone="warning"');
    expect(tabSrc).toContain('!isReadOnlyClient');
    expect(tabSrc).toContain("['OWNER', 'SOCIO', 'CONTADOR'].includes(effectiveCompanyRole ?? '')");

    const hookSrc = readText('src/views/fiscal-bancos/usePapelDia17.ts');
    expect(hookSrc).toContain('unpostedPaidCfdisCount');
  });

  test('AL-11: verifyCfdisSatBatchRepo actualiza estatus SAT y 69-B incluso cuando el periodo está cerrado', async () => {
    const comp = createCompanyRecord({
      name: 'R28 Sat Lock SA',
      rfc: 'RSL260101AA1',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 4,
      userId: 'owner_r28_sat'
    });
    createdCompanyIds.push(comp.id);

    const uuid = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
    const xml = buildCfdi40Xml({
      uuid,
      fecha: '2026-04-12',
      tipoComprobante: 'I',
      serie: 'A',
      folio: '101',
      emisorRfc: 'AAA010101AAA',
      emisorNombre: 'Proveedor Lock SA',
      receptorRfc: comp.rfc,
      receptorNombre: comp.name,
      conceptoPrincipal: 'Servicio',
      claveProdServ: '80101500',
      moneda: 'MXN',
      tipoCambio: 1,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'G03',
      subtotal: 1000,
      descuento: 0,
      ivaTrasladado: 160,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 1160
    });
    const parsed = parseCfdiXmlString(xml);
    const saved = insertParsedCfdiRecord(comp, parsed);
    setPeriodLock(comp.id, 2026, 4, true, 'Mes cerrado');

    const soapXml = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><ConsultaResponse xmlns="http://tempuri.org/"><ConsultaResult xmlns:a="http://schemas.datacontract.org/2004/07/Sat.Cfdi.Negocio.ConsultaCfdi.Servicio"><a:CodigoEstatus>S - Comprobante obtenido satisfactoriamente.</a:CodigoEstatus><a:EsCancelable>Cancelable con aceptación</a:EsCancelable><a:Estado>Cancelado</a:Estado><a:EstatusCancelacion>En proceso</a:EstatusCancelacion><a:ValidacionEFOS>200</a:ValidacionEFOS></ConsultaResult></ConsultaResponse></s:Body></s:Envelope>`;
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async () => new Response(soapXml, { status: 200, headers: { 'Content-Type': 'text/xml' } })) as unknown as typeof fetch
    );

    const res = await verifyCfdisSatBatchRepo(comp.id, [saved.id], 'owner_r28_sat');
    expect(res.checkedCount).toBe(1);
    expect(res.updatedCount).toBe(1);
    const updated = getCfdiById(saved.id);
    expect(updated?.statusSat).toBe('CANCELADO');
  });
});
