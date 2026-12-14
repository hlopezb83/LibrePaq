import { readView } from './vistas-codigo';
import { readPolizaComponent } from './polizas-codigo';
import { readReportComponent } from './reportes-codigo';
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient } from '@tanstack/react-query';
import { unzipSync, strFromU8 } from 'fflate';
import { DeliverableCoverAndRatiosDoc } from '../src/views/reportes/deliverables/DeliverableCoverAndRatiosDoc';
import { DeliverableBalanzaDoc } from '../src/views/reportes/deliverables/DeliverableBalanzaDoc';
import { DeliverableResultadosDoc } from '../src/views/reportes/deliverables/DeliverableResultadosDoc';
import { DeliverableBalanceDoc } from '../src/views/reportes/deliverables/DeliverableBalanceDoc';
import { DeliverableNifSummaryDoc } from '../src/views/reportes/deliverables/DeliverableNifSummaryDoc';
import { DeliverableBancosCxcDoc } from '../src/views/reportes/deliverables/DeliverableBancosCxcDoc';
import { DeliverableDia17Doc } from '../src/views/reportes/deliverables/DeliverableDia17Doc';
import { exportAllDeliverablesCsv } from '../src/views/reportes/deliverables/deliverableCsvExport';
import { localApiClient } from '../src/lib/api-client';
import { buildDeliverablesSheets } from '../src/lib/excel-export';
import { guestDemoApi } from '../src/lib/sandbox/guest-demo-api';
import { getGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { sanitizeSentryString } from '../src/lib/sentry-sanitizer';
import { supabase } from '../src/lib/supabase';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import {
  DEFAULT_DELIVERABLE_CONFIG,
  loadDeliverableBranding,
  saveDeliverableBranding
} from '../src/lib/supabase/supabase-deliverables-branding';
import { db, initDatabase } from '../src/server/db';
import { adminRoutes } from '../src/server/routes/admin.routes';
import { computeExtendedFinancialStatements } from '../src/shared/engine/extended-statements.engine';
import type {
  AccountWithBalance,
  BankReconciliationResponse,
  Company,
  CxcCxpAgingResponse,
  FinancialStatementsResponse,
  FiscalWorkpaperResponse,
  Poliza
} from '../src/shared/types';
import { reverseCancelledCfdiPolizas } from '../src/lib/services/cfdi-reversal.service';

const ROOT = resolve(import.meta.dir, '..');
const readRepo = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8');

const COMPANY: Company = {
  id: 'comp-r27-o4',
  name: 'Comercializadora Regia SA de CV',
  rfc: 'CRE200101XY9',
  regimenFiscal: '601',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00Z',
  organizationId: 'org-r27-1'
};

function makeAcc(overrides: Partial<AccountWithBalance>): AccountWithBalance {
  return {
    id: 'acc-1',
    companyId: COMPANY.id,
    code: '101-01-001',
    name: 'Caja',
    parentCode: null,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: '101.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0,
    ...overrides
  };
}

const SAMPLE_REPORTS: FinancialStatementsResponse = {
  company: COMPANY,
  ejercicio: 2026,
  periodo: 10,
  trialBalance: [
    makeAcc({ id: 'c1', code: '102-01-001', name: 'Bancos', finalBalance: 100_000, satGroupCode: '102.01' }),
    makeAcc({ id: 'c2', code: '105-01-001', name: 'Clientes', finalBalance: 20_000, satGroupCode: '105.01' }),
    makeAcc({ id: 'c3', code: '301-01-001', name: 'Capital Social', type: 'CAPITAL', nature: 'ACREEDORA', finalBalance: 120_000, satGroupCode: '301.01' })
  ],
  totals: { initialDeudor: 0, initialAcreedor: 0, totalCargos: 0, totalAbonos: 0, finalDeudor: 120_000, finalAcreedor: 120_000 },
  incomeStatement: {
    ingresos: [],
    costos: [],
    gastos: [],
    totalIngresos: 80_000,
    totalCostos: 30_000,
    utilidadBruta: 50_000,
    totalGastos: 20_000,
    utilidadOperativa: 30_000,
    utilidadNeta: 25_000,
    periodTotals: {
      totalIngresos: 10_000, totalCostos: 4_000, utilidadBruta: 6_000, totalGastos: 2_000,
      utilidadOperativa: 4_000, totalRifProductos: 0, totalRifGastos: 0, rifNeto: 0,
      utilidadAntesImpuestos: 4_000, totalIsr: 0, utilidadNeta: 4_000
    }
  },
  balanceSheet: {
    activos: [],
    totalActivo: 120_000,
    pasivos: [],
    totalPasivo: 0,
    capital: [],
    totalCapitalBase: 95_000,
    utilidadEjercicio: 25_000,
    totalPasivoMasCapital: 120_000,
    isBalanced: true
  }
};

const SAMPLE_FISCAL = {
  company: COMPANY,
  ejercicio: 2026,
  periodo: 10,
  isrProvisional: {
    esResico: false, ingresosPeriodo: 10_000, ingresosAcumuladosEjercicio: 80_000,
    deduccionesAutorizadasPeriodo: 0, coeficienteUtilidadAplicado: 0.25, utilidadFiscalEstimada: 20_000,
    perdidasFiscalesAplicadas: 0, baseGravableIsr: 20_000, tasaIsrPct: 30, isrCausado: 6_000,
    pagosProvisionalesPrevios: 4_000, isrRetenidoPeriodo: 500, isrNetoAPagar: 1_500
  },
  ivaDefinitivo: {
    actosGravadosCobrado16: 10_000, ivaTrasladadoCobrado: 1_600, ivaAcreditablePagado: 600,
    saldoFavorIvaAcreditable: 0, ivaNetoAPagar: 1_000, saldoFavorIvaRemanente: 0
  },
  resumenLineaCapturaSat: {
    isrProvisionalAPagar: 1_500, ivaDefinitivoAPagar: 1_000,
    retencionesIsrPorEnterar: 0, retencionesIvaPorEnterar: 0, totalEstimadoDia17: 2_500
  }
} as unknown as FiscalWorkpaperResponse;

const SAMPLE_AGING = {
  company: COMPANY,
  asOfDate: '2026-10-31',
  cxcItems: [{ rfc: 'CLI010101AAA', nombre: 'Cliente Demo', saldoInsolutoMxn: 20_000, totalOriginalMxn: 20_000, totalPagadoMxn: 0, daysPast: 15 }],
  cxpItems: [],
  cxcBuckets: { '0_30': 20_000, '31_60': 0, '61_90': 0, '90_PLUS': 0 },
  cxpBuckets: { '0_30': 0, '31_60': 0, '61_90': 0, '90_PLUS': 0 },
  cxcTotal: 20_000,
  cxpTotal: 0
} as unknown as CxcCxpAgingResponse;

const SAMPLE_RECON = {
  account: { id: 'c1', companyId: COMPANY.id, code: '102-01-001', name: 'Bancos' },
  ejercicio: 2026,
  periodo: 10,
  summary: {
    saldoBancoCierre: 100_000,
    saldoFinalLibros: 100_000,
    movimientosConciliados: 2,
    movimientosPendientesBanco: 0,
    movimientosPendientesLibros: 0
  },
  statementLines: [],
  bookMovements: []
} as unknown as BankReconciliationResponse;

describe('Ronda 27 Ola 4: Privacidad, NIF B-4, Segmentos Dossier, Admin Guard y Quick Wins', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    while (spies.length > 0) spies.pop()?.mockRestore();
  });

  test('1. [AL-01] saveDeliverableBranding aísla campos privados en org_* y loadDeliverableBranding fusiona sin filtrar notas', async () => {
    expect(supabase).not.toBeNull();
    if (!supabase) return;

    const upserts: Array<Record<string, unknown>> = [];
    let mockCompRow: Record<string, unknown> | null = null;
    let mockOrgRow: Record<string, unknown> | null = null;

    spies.push(
      spyOn(supabase, 'from').mockImplementation((() => ({
        upsert: async (payload: Record<string, unknown>) => {
          upserts.push(payload);
          return { error: null };
        },
        select: () => ({
          eq: (_col: string, scopeKey: string) => {
            const chain = {
              eq: () => chain,
              maybeSingle: async () => ({
                data: scopeKey.startsWith('org_') ? mockOrgRow : mockCompRow,
                error: null
              })
            };
            return chain;
          }
        })
      })) as unknown as typeof supabase.from)
    );

    const cfg = {
      ...DEFAULT_DELIVERABLE_CONFIG,
      firmName: 'Despacho Elite SC',
      logoDataUrl: 'data:image/png;base64,ORG_LOGO',
      legalRepName: 'Lic. Privado Empresa A',
      legalRepTitle: 'Apoderado Legal',
      accountantNotes: 'Nota confidencial Empresa A'
    };

    const res = await saveDeliverableBranding(COMPANY.id, cfg, {
      organizationId: 'org-r27-1',
      saveAtOrgLevel: true
    });
    expect(res.savedToCloud).toBe(true);

    const orgPayload = upserts.find((u) => u.scope_key === 'org_org-r27-1');
    const compPayload = upserts.find((u) => u.scope_key === `comp_${COMPANY.id}`);
    expect(orgPayload).toBeDefined();
    expect(compPayload).toBeDefined();
    expect(orgPayload?.firm_name).toBe('Despacho Elite SC');
    expect(orgPayload?.logo_data_url).toBe('data:image/png;base64,ORG_LOGO');
    expect('legal_rep_name' in (orgPayload ?? {})).toBe(false);
    expect('legal_rep_title' in (orgPayload ?? {})).toBe(false);
    expect('notes_text' in (orgPayload ?? {})).toBe(false);
    expect(compPayload?.legal_rep_name).toBe('Lic. Privado Empresa A');
    expect(compPayload?.notes_text).toBe('Nota confidencial Empresa A');

    // Fusión: org_* actualiza logo/firmName y comp_* aporta notas/rep sin fugas desde org_*
    mockOrgRow = {
      firm_name: 'Despacho Renovado SC',
      logo_data_url: 'data:image/png;base64,NEW_ORG_LOGO',
      auditor_name: 'C.P.C. Nuevo Auditor',
      legal_rep_name: 'FUGA_NO_DEBE_PASAR',
      notes_text: 'NOTA_AJENA_NO_DEBE_FILTRARSE',
      updated_at: '2026-11-10T10:00:00Z'
    };
    mockCompRow = {
      firm_name: 'Despacho Viejo SC',
      logo_data_url: 'data:image/png;base64,OLD_COMP_LOGO',
      legal_rep_name: 'Ing. Privado Empresa B',
      legal_rep_title: 'Director General',
      notes_text: 'Nota exclusiva Empresa B',
      updated_at: '2026-11-01T10:00:00Z'
    };

    const merged = await loadDeliverableBranding(COMPANY.id, { organizationId: 'org-r27-1' });
    expect(merged.firmName).toBe('Despacho Renovado SC');
    expect(merged.logoDataUrl).toBe('data:image/png;base64,NEW_ORG_LOGO');
    expect(merged.auditorName).toBe('C.P.C. Nuevo Auditor');
    expect(merged.legalRepName).toBe('Ing. Privado Empresa B');
    expect(merged.accountantNotes).toBe('Nota exclusiva Empresa B');

    // Si otra empresa no tiene comp_* aún, jamás hereda notas/rep de org_*
    mockCompRow = null;
    const freshCompanyBranding = await loadDeliverableBranding('comp-nueva-c', { organizationId: 'org-r27-1' });
    expect(freshCompanyBranding.firmName).toBe('Despacho Renovado SC');
    expect(freshCompanyBranding.legalRepName).not.toBe('FUGA_NO_DEBE_PASAR');
    expect(freshCompanyBranding.accountantNotes).toBe('');
  });

  test('2. [AL-11a] buildEquityChangesStatement modela Reserva Legal como reclasificación de suma cero sin dividendos negativos', () => {
    const prevTB: AccountWithBalance[] = [
      makeAcc({ id: 'p-101', code: '101-01-001', name: 'Caja', finalBalance: 200_000 }),
      makeAcc({ id: 'p-301', code: '301-01-001', name: 'Capital Social', type: 'CAPITAL', nature: 'ACREEDORA', satGroupCode: '301.01', finalBalance: 100_000 }),
      makeAcc({ id: 'p-303', code: '303-01-001', name: 'Reserva Legal', type: 'CAPITAL', nature: 'ACREEDORA', satGroupCode: '303.01', finalBalance: 0 }),
      makeAcc({ id: 'p-304', code: '304-01-001', name: 'Resultados Acumulados', type: 'CAPITAL', nature: 'ACREEDORA', satGroupCode: '304.01', finalBalance: 0 }),
      makeAcc({ id: 'p-401', code: '401-01-001', name: 'Ventas', type: 'INGRESOS', nature: 'ACREEDORA', satGroupCode: '401.01', finalBalance: 100_000 })
    ];
    const currTB: AccountWithBalance[] = [
      makeAcc({ id: 'c-101', code: '101-01-001', name: 'Caja', initialBalanceComputed: 200_000, finalBalance: 240_000 }),
      makeAcc({ id: 'c-301', code: '301-01-001', name: 'Capital Social', type: 'CAPITAL', nature: 'ACREEDORA', satGroupCode: '301.01', initialBalanceComputed: 100_000, finalBalance: 100_000 }),
      makeAcc({ id: 'c-303', code: '303-01-001', name: 'Reserva Legal', type: 'CAPITAL', nature: 'ACREEDORA', satGroupCode: '303.01', initialBalanceComputed: 0, finalBalance: 5_000 }),
      makeAcc({ id: 'c-304', code: '304-01-001', name: 'Resultados Acumulados', type: 'CAPITAL', nature: 'ACREEDORA', satGroupCode: '304.01', initialBalanceComputed: 0, finalBalance: 95_000 }),
      makeAcc({ id: 'c-401', code: '401-01-001', name: 'Ventas', type: 'INGRESOS', nature: 'ACREEDORA', satGroupCode: '401.01', initialBalanceComputed: 0, finalBalance: 40_000 })
    ];

    const ext = computeExtendedFinancialStatements({
      company: COMPANY,
      ejercicio: 2026,
      periodo: 3,
      currentTrialBalance: currTB,
      previousTrialBalance: prevTB
    });

    expect(ext.equityChanges.isBalanced).toBe(true);
    const reservaRow = ext.equityChanges.rows.find((r) => r.id === 'reserva');
    expect(reservaRow).toBeDefined();
    expect(reservaRow?.reservaLegal).toBe(5_000);
    expect(reservaRow?.resultadosAcumulados).toBe(-5_000);
    expect(reservaRow?.total).toBe(0);
    expect(ext.equityChanges.rows.some((r) => r.id === 'resultados-acum')).toBe(false);
  });

  test('3. [AL-11b] selectedSegmentLabel y aviso consolidado en Dossier imprimible, Excel y CSV', () => {
    const segLabel = 'SUC-MTY — Sucursal Monterrey';
    const baseSig = {
      company: COMPANY, year: 2026, period: 10, mesNombre: 'Octubre',
      firmName: 'Despacho Test', issuanceDate: '2026-10-31',
      auditorName: 'C.P. Test', auditorCedula: '123456',
      legalRepName: 'Rep Legal', legalRepTitle: 'Director',
      selectedSegmentLabel: segLabel
    };

    const ext = computeExtendedFinancialStatements({
      company: COMPANY, ejercicio: 2026, periodo: 10, currentTrialBalance: SAMPLE_REPORTS.trialBalance
    });

    const docsHtml = [
      renderToStaticMarkup(createElement(DeliverableCoverAndRatiosDoc, { ...baseSig, reportsData: SAMPLE_REPORTS, fiscalData: SAMPLE_FISCAL })),
      renderToStaticMarkup(createElement(DeliverableBalanzaDoc, { ...baseSig, trialBalance: SAMPLE_REPORTS.trialBalance, totals: SAMPLE_REPORTS.totals })),
      renderToStaticMarkup(createElement(DeliverableResultadosDoc, { ...baseSig, incomeStatement: SAMPLE_REPORTS.incomeStatement })),
      renderToStaticMarkup(createElement(DeliverableBalanceDoc, { ...baseSig, balanceSheet: SAMPLE_REPORTS.balanceSheet })),
      renderToStaticMarkup(createElement(DeliverableNifSummaryDoc, { ...baseSig, extendedStatements: ext, agingData: SAMPLE_AGING })),
      renderToStaticMarkup(createElement(DeliverableBancosCxcDoc, { ...baseSig, bankReconciliations: [SAMPLE_RECON], agingData: SAMPLE_AGING, trialBalance: SAMPLE_REPORTS.trialBalance })),
      renderToStaticMarkup(createElement(DeliverableDia17Doc, { ...baseSig, fechaVencimientoDia17: '17 de noviembre de 2026', fiscalData: SAMPLE_FISCAL, isrSaldoNoAplicado: 0 }))
    ];
    for (const html of docsHtml) {
      expect(html).toContain(segLabel);
    }
    expect(docsHtml[0]).toContain('Cifras consolidadas a nivel RFC (no segmentables)');
    expect(docsHtml[4]).toContain('Cifras consolidadas a nivel RFC (no segmentables)');
    expect(docsHtml[5]).toContain('Cifras consolidadas a nivel RFC (no segmentables)');
    expect(docsHtml[6]).toContain('Cifras consolidadas a nivel RFC (no segmentables)');

    const sheets = buildDeliverablesSheets({
      reportsData: SAMPLE_REPORTS, fiscalData: SAMPLE_FISCAL, extendedStatements: ext,
      bankReconciliations: [SAMPLE_RECON], agingData: SAMPLE_AGING,
      company: COMPANY, year: 2026, period: 10, mesNombre: 'Octubre',
      formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%'),
      includeCoverRatios: true, includeBalanza: true, includeResultados: true,
      includeBalance: true, includeDia17: true, includeNifAging: true,
      selectedSegmentLabel: segLabel
    });
    const sheetText = (name: string) => JSON.stringify(sheets.find((s) => s.sheet === name)?.data ?? []);
    expect(sheetText('Resumen Ejecutivo')).toContain(segLabel);
    expect(sheetText('Balanza')).toContain(segLabel);
    expect(sheetText('Estado de Resultados')).toContain(segLabel);
    expect(sheetText('Balance General')).toContain(segLabel);
    expect(sheetText('Papel Dia 17')).toContain('Cifras consolidadas a nivel RFC (no segmentables)');
    expect(sheetText('Conciliación Bancaria')).toContain('Cifras consolidadas a nivel RFC (no segmentables)');
    expect(sheetText('Antigüedad CxC-CxP')).toContain('Cifras consolidadas a nivel RFC (no segmentables)');

    let capturedBlob: Blob | null = null;
    const origUrl = Object.getOwnPropertyDescriptor(globalThis, 'URL');
    const origDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'URL', {
      value: {
        createObjectURL: (b: Blob) => { capturedBlob = b; return 'blob:mock'; },
        revokeObjectURL: () => {}
      },
      configurable: true
    });
    Object.defineProperty(globalThis, 'document', {
      value: { createElement: () => ({ href: '', download: '', click: () => {} }) },
      configurable: true
    });
    try {
      const ok = exportAllDeliverablesCsv({
        reportsData: SAMPLE_REPORTS, fiscalData: SAMPLE_FISCAL, extendedStatements: ext,
        bankReconciliations: [SAMPLE_RECON], agingData: SAMPLE_AGING,
        company: COMPANY, year: 2026, period: 10,
        formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%'),
        includeCoverRatios: true, includeBalanza: true, includeResultados: true,
        includeBalance: true, includeDia17: true, includeNifAging: true,
        selectedSegmentLabel: segLabel
      });
      expect(ok).toBe(true);
      expect(capturedBlob).not.toBeNull();
    } finally {
      if (origUrl) Object.defineProperty(globalThis, 'URL', origUrl);
      else Reflect.deleteProperty(globalThis, 'URL');
      if (origDoc) Object.defineProperty(globalThis, 'document', origDoc);
      else Reflect.deleteProperty(globalThis, 'document');
    }
    expect(Object.getOwnPropertyDescriptor(globalThis, 'URL')).toEqual(origUrl);
    expect(Object.getOwnPropertyDescriptor(globalThis, 'document')).toEqual(origDoc);
    const zipBytesPromise = (capturedBlob as unknown as Blob).arrayBuffer();
    return zipBytesPromise.then((ab) => {
      const unzipped = unzipSync(new Uint8Array(ab));
      expect(strFromU8(unzipped['Resumen_Ejecutivo.csv']!)).toContain(segLabel);
      expect(strFromU8(unzipped['Papel_Fiscal.csv']!)).toContain('Cifras consolidadas a nivel RFC (no segmentables)');
      expect(strFromU8(unzipped['Conciliacion_Bancaria.csv']!)).toContain('Cifras consolidadas a nivel RFC (no segmentables)');
      expect(strFromU8(unzipped['Antiguedad_Resumen.csv']!)).toContain('Cifras consolidadas a nivel RFC (no segmentables)');
    });
  });

  test('4. [AL-04] /api/admin/* rechaza con HTTP 403 USER_SUSPENDED a actores suspendidos', async () => {
    initDatabase();
    db.prepare('DELETE FROM admin_user_overrides WHERE user_id = ?').run('usr-susp-r27');
    db.prepare(
      `INSERT INTO admin_user_overrides (user_id, platform_role, status, updated_at)
       VALUES (?, 'SUPERADMIN', 'SUSPENDIDO', ?)`
    ).run('usr-susp-r27', new Date().toISOString());

    try {
      const res = await adminRoutes.request('/admin/metrics', {
        headers: { 'x-user-id': 'usr-susp-r27', 'x-user-email': 'susp@librepaq.test' }
      });
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error?: string };
      expect(body.error).toBe('USER_SUSPENDED: Cuenta suspendida.');
    } finally {
      db.prepare('DELETE FROM admin_user_overrides WHERE user_id = ?').run('usr-susp-r27');
    }
  });

  test('5. [AL-03 & AL-12a] Reset cross-RFC en useReportesManager y enrutamiento de reverseCancelledCfdiPoliza vía apiClient', async () => {
    const repSrc = readReportComponent('src/views/reportes/useReportesManager.ts');
    expect(repSrc).toContain('setAnexo24Options({');
    expect(repSrc).toContain('setResultadosExportContext({})');
    expect(repSrc).toContain('[activeCompanyId]');

    const revSrc = readRepo('src/lib/services/cfdi-reversal.service.ts');
    expect(revSrc).not.toContain('supabase.rpc');
    expect(revSrc).toContain('apiClient.unlinkReversedCancelledCfdis');
    expect(typeof localApiClient.unlinkReversedCancelledCfdis).toBe('function');
    expect(typeof supabaseCloudApi.unlinkReversedCancelledCfdis).toBe('function');
    expect(typeof guestDemoApi.unlinkReversedCancelledCfdis).toBe('function');

    // Prueba guestDemoApi.unlinkReversedCancelledCfdis
    const demoState = getGuestDemoState();
    const firstDemoCompanyId = demoState.companies[0]?.id ?? 'comp-demo-1';
    demoState.cfdis.push({
      id: 'cfdi-demo-canc-r27',
      companyId: firstDemoCompanyId,
      uuid: '11111111-1111-4111-8111-111111111111',
      fecha: '2026-10-01',
      tipoComprobante: 'I',
      direction: 'RECIBIDO',
      serie: 'A',
      folio: '999',
      emisorRfc: 'AAA010101AAA',
      emisorNombre: 'Emisor',
      receptorRfc: 'BBB010101BBB',
      receptorNombre: 'Receptor',
      conceptoPrincipal: 'Test',
      claveProdServ: '80101500',
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: 100,
      descuento: 0,
      ivaTrasladado: 16,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 116,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'G03',
      statusSat: 'CANCELADO',
      polizaId: 'pol-demo-orig',
      polizaFolio: 'EGR-1',
      xmlRaw: ''
    });
    try {
      const demoUnlink = await guestDemoApi.unlinkReversedCancelledCfdis(
        firstDemoCompanyId,
        ['cfdi-demo-canc-r27'],
        'pol-demo-rev'
      );
      expect(demoUnlink.unlinkedCount).toBe(1);
      const updated = demoState.cfdis.find((c) => c.id === 'cfdi-demo-canc-r27');
      expect(updated?.polizaId).toBeNull();
    } finally {
      demoState.cfdis = demoState.cfdis.filter((c) => c.id !== 'cfdi-demo-canc-r27');
    }

    const calls: Array<{ companyId: string; cfdiIds: string[]; reversePolizaId?: string }> = [];
    const mockUnlink = async (companyId: string, cfdiIds: string[], reversePolizaId?: string) => {
      calls.push({ companyId, cfdiIds, reversePolizaId });
      return { unlinkedCount: cfdiIds.length };
    };
    spies.push(
      spyOn(localApiClient, 'unlinkReversedCancelledCfdis').mockImplementation(mockUnlink),
      spyOn(supabaseCloudApi, 'unlinkReversedCancelledCfdis').mockImplementation(mockUnlink)
    );
    const origPol: Poliza = {
      id: 'pol-o1', companyId: 'comp-1', tipo: 'EGRESO', folio: 1, fecha: '2026-10-05',
      ejercicio: 2026, periodo: 10, concepto: 'Gasto', cfdiUuid: 'U1', cfdiUuids: ['U1'],
      origin: 'ADD_AUTO', totalCargos: 100, totalAbonos: 100, isBalanced: true,
      createdAt: '2026-10-05T00:00:00Z', movements: []
    };
    const revPol: Poliza = { ...origPol, id: 'pol-r1', folio: 2 };
    const created = await reverseCancelledCfdiPolizas({
      companyId: 'comp-1', currentYear: 2026, currentPeriod: 10,
      isPeriodLocked: false, isReadOnlyClient: false,
      targetCfdis: [{ id: 'c-1', uuid: 'U1', polizaId: 'pol-o1' }],
      queryClient: new QueryClient(),
      getPolizasFn: async () => [origPol],
      createPolizaFn: async () => revPol,
      toast: { success: () => {}, info: () => {}, warning: () => {}, error: () => {} }
    });
    expect(created).toBe(1);
    expect(calls).toEqual([{ companyId: 'comp-1', cfdiIds: ['c-1'], reversePolizaId: 'pol-r1' }]);
  });

  test('6. [AL-12b & Quick Wins] useSubmitLock, Dashboard EFOS/parcial, AppShell support readonly, toFriendlyErrorMessage y Sentry CLABE/UUID/RFC-i', () => {
    const lockTargets = [
      'src/views/cfdi/sat-soap/useSatSoapFielManager.ts',
      'src/views/polizas/AsambleaTraspasoModal.tsx',
      'src/views/polizas/PolizasHeaderActions.tsx',
      'src/views/cfdi/useAddCfdiMutations.ts',
      'src/views/dashboard/useDashboardDerivedAndMutations.ts',
      'src/views/fiscal-bancos/useConciliacionTabActions.ts',
      'src/views/catalogo/AccountEditorModal.tsx'
    ];
    for (const rel of lockTargets) {
      const src = rel.startsWith('src/views/polizas/') ? readPolizaComponent(rel)
        : rel.endsWith('/AccountEditorModal.tsx') ? readView(rel,'FormularioDeCuenta') : readRepo(rel);
      expect(src).toContain('useSubmitLock');
      expect(
        src.includes('.runLocked(') || src.includes('wrapMutationWithLock(') || src.includes('useLockedMutation(')
      ).toBe(true);
    }

    const dashSrc = readRepo('src/views/dashboard/useDashboardDerivedAndMutations.ts');
    expect(dashSrc).toContain('failedCount');
    expect(dashSrc).toContain('res.errors');
    expect(dashSrc).toContain('res.count === 0 && failedCount > 0');

    const shellDataSrc = readRepo('src/components/shell/useAppShellData.ts');
    expect(shellDataSrc).toContain('toFriendlyErrorMessage(err');

    const shellSrc = readView('src/components/AppShell.tsx', 'MarcoAplicacion', 'EspacioDeTrabajo', 'useAccesosGlobales.ts#useAccesosGlobales');
    const roMatches = shellSrc.match(/isReadOnlyClient=\{isReadOnlyClient \|\| isReadOnlySupportMode\}/g) ?? [];
    expect(roMatches.length).toBeGreaterThanOrEqual(2);

    const sanitized = sanitizeSentryString(
      'JWT eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.abc12345 | rfc cre200101xy9 | clabe 012180001234567890 | uuid 550e8400-e29b-41d4-a716-abc123456def'
    );
    expect(sanitized).toContain('[REDACTED_JWT]');
    expect(sanitized).toContain('[REDACTED_RFC]');
    expect(sanitized).toContain('[REDACTED_CLABE]');
    expect(sanitized).toContain('[REDACTED_UUID]');
    expect(sanitized).not.toContain('cre200101xy9');
    expect(sanitized).not.toContain('012180001234567890');
    expect(sanitized).not.toContain('550e8400-e29b-41d4-a716-abc123456def');
  });

  test('7. Invariantes: <= 350 líneas en todos los src/ asignados y 0 : any / as any en UI', () => {
    const ownedSrcFiles = [
      'src/lib/supabase/supabase-deliverables-branding.ts',
      'src/shared/engine/extended-statements.engine.ts',
      'src/views/reportes/deliverables/ExecutiveDeliverablePackageModal.tsx',
      'src/views/reportes/deliverables/useExecutiveDeliverables.ts',
      'src/views/reportes/deliverables/DeliverableCoverAndRatiosDoc.tsx',
      'src/views/reportes/deliverables/DeliverableBalanzaDoc.tsx',
      'src/views/reportes/deliverables/DeliverableResultadosDoc.tsx',
      'src/views/reportes/deliverables/DeliverableBalanceDoc.tsx',
      'src/views/reportes/deliverables/DeliverableNifSummaryDoc.tsx',
      'src/views/reportes/deliverables/DeliverableBancosCxcDoc.tsx',
      'src/views/reportes/deliverables/DeliverableDia17Doc.tsx',
      'src/views/reportes/deliverables/deliverableCsvExport.ts',
      'src/lib/excel-export.ts',
      'src/server/routes/admin.routes.ts',
      'src/views/reportes/useReportesManager.ts',
      'src/lib/api-client.ts',
      'src/lib/supabase/supabase-client-facade.ts',
      'src/lib/api/polizas-and-cfdi.api.ts',
      'src/lib/sandbox/guest-demo-api.ts',
      'src/lib/services/cfdi-reversal.service.ts',
      'src/server/routes/cfdi.routes.ts',
      'src/lib/sentry-sanitizer.ts',
      'src/views/cfdi/sat-soap/useSatSoapFielManager.ts',
      'src/views/polizas/AsambleaTraspasoModal.tsx',
      'src/views/polizas/PolizasHeaderActions.tsx',
      'src/views/cfdi/useAddCfdiMutations.ts',
      'src/views/dashboard/useDashboardDerivedAndMutations.ts',
      'src/views/fiscal-bancos/useConciliacionTabActions.ts',
      'src/views/catalogo/AccountEditorModal.tsx',
      'src/components/AppShell.tsx',
      'src/components/shell/useAppShellData.ts'
    ];
    for (const rel of ownedSrcFiles) {
      const content = readRepo(rel);
      const lineCount = content.split('\n').length;
      expect(lineCount).toBeLessThanOrEqual(350);
      if (rel.startsWith('src/views/') || rel.startsWith('src/components/')) {
        expect(content).not.toMatch(/:\s*any\b/);
        expect(content).not.toMatch(/\bas\s+any\b/);
      }
    }
  });
});
