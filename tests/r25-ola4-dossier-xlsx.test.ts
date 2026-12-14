import { readReportComponent } from './reportes-codigo';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../src/context/ToastContext';
import { strFromU8, unzipSync } from 'fflate';
import { DeliverableCoverAndRatiosDoc } from '../src/views/reportes/deliverables/DeliverableCoverAndRatiosDoc';
import { computeCxcCxpBalanzaTieOut } from '../src/views/reportes/deliverables/DeliverableBancosCxcDoc';
import { exportAllDeliverablesCsv, buildPapelFiscalCsvRows } from '../src/views/reportes/deliverables/deliverableCsvExport';
import { generateDeliverableSummaryText } from '../src/views/reportes/deliverables/deliverableSummaryText';
import { buildBalanzaSheetData } from '../src/lib/excel-deliverable-sheets';
import { buildDia17SheetData } from '../src/lib/excel-dia17-sheet';
import { buildDeliverablesSheets } from '../src/lib/excel-export';
import {
  DEFAULT_DELIVERABLE_CONFIG,
  mapSupabaseBrandingRow,
  type DeliverableBrandingConfig
} from '../src/lib/supabase/supabase-deliverables-branding';
import { computeExtendedFinancialStatements } from '../src/shared/engine/extended-statements.engine';
import { computeExecutiveFinancialRatios } from '../src/shared/engine/financial-ratios.engine';
import type {
  AccountWithBalance,
  BankReconciliationResponse,
  Company,
  CxcCxpAgingResponse,
  FinancialStatementsResponse,
  FiscalWorkpaperResponse,
  Poliza
} from '../src/shared/types';
import { computeDashboardTrialBalanceSummary, resolveLedgerAccountId } from '../src/lib/services/dashboard.helpers';
import { computeCxcCxpAmarreSummary } from '../src/views/fiscal-bancos/CxcCxpAmarreCard';
import { EstadoResultadosTab } from '../src/views/reportes/EstadoResultadosTab';
import { printDiarioOrAuxiliarReport } from '../src/views/reportes/auxiliaresDiarioExport';

const COMPANY: Company = {
  id: 'comp_r25_ola4',
  name: 'COMERCIALIZADORA R25 S.A. DE C.V.',
  rfc: 'CRV250101AB1',
  regimenFiscal: '601 - General de Ley Personas Morales',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00.000Z'
};

const BRANDING: DeliverableBrandingConfig = {
  firmName: 'DESPACHO NORTE CONTADORES S.C.',
  preparerName: 'L.C. Sofía Vega',
  auditorName: 'C.P.C. Héctor Ruiz',
  auditorCedula: 'Céd. Prof. 7766554',
  legalRepName: 'Ing. Patricia Lara',
  legalRepTitle: 'Administradora Única',
  issuanceCity: 'Monterrey, N.L.',
  logoDataUrl: '',
  accountantNotes: 'Dossier conciliado al 100%.'
};

function makeAcc(overrides: Partial<AccountWithBalance> & Pick<AccountWithBalance, 'id' | 'code' | 'name'>): AccountWithBalance {
  return {
    companyId: COMPANY.id,
    parentCode: null,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: overrides.code.slice(0, 3),
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0,
    ...overrides
  };
}

function makeFixture() {
  const trialBalance: AccountWithBalance[] = [
    makeAcc({ id: 'a101', code: '101-01-001', name: 'Caja', satGroupCode: '101.01', initialBalanceComputed: 10_000, periodCharges: 5_000, periodCredits: 0, finalBalance: 15_000 }),
    makeAcc({ id: 'a102', code: '1190-001', name: 'Banco Personalizado', satGroupCode: '102.01', initialBalanceComputed: 40_000, periodCharges: 60_000, periodCredits: 15_000, finalBalance: 85_000 }),
    makeAcc({ id: 'a103', code: '103-01-001', name: 'CETES 28D', satGroupCode: '103.01', initialBalanceComputed: 20_000, periodCharges: 0, periodCredits: 0, finalBalance: 20_000 }),
    makeAcc({ id: 'a105', code: '1210-001', name: 'Clientes Custom', satGroupCode: '105.01', initialBalanceComputed: 30_000, periodCharges: 20_000, periodCredits: 0, finalBalance: 50_000 }),
    makeAcc({ id: 'p201', code: '2110-001', name: 'Proveedores Custom', type: 'PASIVO', nature: 'ACREEDORA', satGroupCode: '201.01', initialBalanceComputed: 20_000, periodCharges: 0, periodCredits: 10_000, finalBalance: 30_000 }),
    makeAcc({ id: 'c301', code: '301-01-001', name: 'Capital Social', type: 'CAPITAL', nature: 'ACREEDORA', satGroupCode: '301.01', initialBalanceComputed: 80_000, periodCharges: 0, periodCredits: 0, finalBalance: 80_000 }),
    makeAcc({ id: 'i401', code: '401-01-001', name: 'Ventas', type: 'INGRESOS', nature: 'ACREEDORA', satGroupCode: '401.01', periodCharges: 0, periodCredits: 85_000, finalBalance: 85_000 }),
    makeAcc({ id: 'g601', code: '601-01-001', name: 'Gastos', type: 'GASTOS', nature: 'DEUDORA', satGroupCode: '601.01', periodCharges: 25_000, periodCredits: 0, finalBalance: 25_000 })
  ];
  const reportsData: FinancialStatementsResponse = {
    company: COMPANY,
    ejercicio: 2026,
    periodo: 10,
    trialBalance,
    totals: {
      initialDeudor: 100_000,
      initialAcreedor: 100_000,
      totalCargos: 110_000,
      totalAbonos: 110_000,
      finalDeudor: 195_000,
      finalAcreedor: 195_000
    },
    incomeStatement: {
      ingresos: [trialBalance[6]!],
      totalIngresos: 85_000,
      costos: [],
      totalCostos: 0,
      utilidadBruta: 85_000,
      gastos: [trialBalance[7]!],
      totalGastos: 25_000,
      utilidadOperativa: 60_000,
      utilidadNeta: 60_000,
      periodTotals: {
        totalIngresos: 85_000,
        totalCostos: 0,
        utilidadBruta: 85_000,
        totalGastos: 25_000,
        utilidadOperativa: 60_000,
        totalRifProductos: 0,
        totalRifGastos: 0,
        rifNeto: 0,
        utilidadAntesImpuestos: 60_000,
        totalIsr: 0,
        utilidadNeta: 60_000
      }
    },
    balanceSheet: {
      activos: trialBalance.slice(0, 4),
      totalActivo: 170_000,
      pasivos: [trialBalance[4]!],
      totalPasivo: 30_000,
      capital: [trialBalance[5]!],
      totalCapitalBase: 80_000,
      utilidadEjercicio: 60_000,
      totalPasivoMasCapital: 170_000,
      isBalanced: true
    }
  };
  const fiscalData: FiscalWorkpaperResponse = {
    company: COMPANY,
    ejercicio: 2026,
    periodo: 10,
    parameters: {
      companyId: COMPANY.id,
      ejercicio: 2026,
      coeficienteUtilidad: 0.25,
      perdidasFiscalesPendientes: 1_000,
      pagosProvisionalesAnteriores: 2_000,
      saldoFavorIvaAnterior: 500,
      tipoCambioDofCierre: 20
    },
    isrProvisional: {
      regimenClave: '601',
      esResico: false,
      ingresosPeriodo: 85_000,
      ingresosAcumuladosEjercicio: 85_000,
      deduccionesAutorizadasPeriodo: 12_000,
      deduccionesAcumuladasEjercicio: 12_000,
      coeficienteUtilidadAplicado: 0.25,
      ptuPagadaAplicada: 500,
      utilidadFiscalEstimada: 20_750,
      perdidasFiscalesAplicadas: 1_000,
      baseGravableIsr: 19_750,
      tasaIsrPct: 30,
      isrCausado: 5_925,
      pagosProvisionalesPrevios: 2_000,
      isrRetenidoPeriodo: 300,
      isrNetoAPagar: 3_625
    },
    ivaDefinitivo: {
      actosGravadosCobrado16: 85_000,
      ivaTrasladadoCobrado: 13_600,
      ivaAcreditablePagado: 4_000,
      ivaRetenidoPorPagar: 0,
      ivaRetenidoAcreditable: 600,
      saldoFavorIvaAcreditable: 500,
      ivaNetoAPagar: 8_500,
      saldoFavorIvaRemanente: 0
    },
    fluctuacionCambiaria: {
      cfdisUsdCount: 0,
      saldoMonedaExtranjeraUsd: 0,
      tipoCambioPromedioRegistro: 20,
      tipoCambioDofCierre: 20,
      valuacionLibrosMxn: 0,
      valuacionCierreDofMxn: 0,
      diferenciaCambiariaMxn: 0,
      tipoDiferencia: 'SIN_CAMBIO'
    },
    resumenLineaCapturaSat: {
      isrProvisionalAPagar: 3_625,
      ivaDefinitivoAPagar: 8_500,
      retencionesIsrPorEnterar: 400,
      retencionesIvaPorEnterar: 200,
      totalEstimadoDia17: 12_725
    }
  };
  const extendedStatements = computeExtendedFinancialStatements({
    company: COMPANY,
    ejercicio: 2026,
    periodo: 10,
    currentTrialBalance: trialBalance
  });
  const bankReconciliations: BankReconciliationResponse[] = [
    {
      account: trialBalance[1]!,
      ejercicio: 2026,
      periodo: 10,
      summary: {
        saldoInicialLibros: 40_000,
        saldoFinalLibros: 85_000,
        totalDepositosBanco: 60_000,
        totalRetirosBanco: 15_000,
        saldoBancoCierre: 85_000,
        movimientosConciliados: 2,
        movimientosPendientesBanco: 0,
        movimientosPendientesLibros: 0
      },
      statementLines: [],
      bookMovements: []
    }
  ];
  const agingData: CxcCxpAgingResponse = {
    companyId: COMPANY.id,
    asOfDate: '2026-10-31',
    cxcTotal: 45_000,
    cxpTotal: 30_000,
    cxcBuckets: { '0_30': 45_000, '31_60': 0, '61_90': 0, '90_PLUS': 0 },
    cxpBuckets: { '0_30': 30_000, '31_60': 0, '61_90': 0, '90_PLUS': 0 },
    cxcItems: [
      {
        cfdiId: 'c1',
        uuid: 'UUID-CXC-1',
        direction: 'EMITIDO',
        serieFolio: 'F-1',
        rfc: 'CLI010101AA1',
        nombre: 'Cliente Uno',
        fecha: '2026-10-15',
        moneda: 'MXN',
        tipoCambio: 1,
        totalOriginalMxn: 45_000,
        totalPagadoMxn: 0,
        saldoInsolutoMxn: 45_000,
        daysPast: 16,
        bucket: '0_30',
        parcialidades: []
      }
    ],
    cxpItems: [
      {
        cfdiId: 'p1',
        uuid: 'UUID-CXP-1',
        direction: 'RECIBIDO',
        serieFolio: 'P-1',
        rfc: 'PRV010101BB1',
        nombre: 'Proveedor Uno',
        fecha: '2026-10-20',
        moneda: 'MXN',
        tipoCambio: 1,
        totalOriginalMxn: 30_000,
        totalPagadoMxn: 0,
        saldoInsolutoMxn: 30_000,
        daysPast: 11,
        bucket: '0_30',
        parcialidades: []
      }
    ]
  };
  return { reportsData, fiscalData, extendedStatements, bankReconciliations, agingData };
}

const cellVal = (c: unknown): string =>
  typeof c === 'object' && c !== null && 'value' in c
    ? String((c as { value?: unknown }).value ?? '')
    : String(c ?? '');

describe('Ronda 25 - Ola 4: Dossier PDF/XLSX/CSV/WhatsApp, Branding, Diario UUID y Dashboard', () => {
  test('1. Todas las 10 hojas del Dossier Excel incluyen membrete y firmas con branding, y fallback LIBREPAQ PRO ERP sin branding', () => {
    const { reportsData, fiscalData, extendedStatements, bankReconciliations, agingData } = makeFixture();
    const fmt = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%');

    const brandedSheets = buildDeliverablesSheets({
      reportsData,
      fiscalData,
      company: COMPANY,
      year: 2026,
      period: 10,
      formatVerticalPct: fmt,
      extendedStatements,
      bankReconciliations,
      agingData,
      mesNombre: 'Octubre',
      includeCoverRatios: true,
      branding: BRANDING
    });

    expect(brandedSheets).toHaveLength(10);
    for (const sheet of brandedSheets) {
      expect(cellVal(sheet.data[0]?.[0])).toContain(BRANDING.firmName);
      expect(cellVal(sheet.data[0]?.[0])).not.toContain('LIBREPAQ PRO ERP');
      const flat = sheet.data.flat().map(cellVal);
      expect(flat.some((v) => v.includes(`Elaboró: ${BRANDING.preparerName}`))).toBe(true);
      expect(flat.some((v) => v.includes(`Revisó / Dictaminó: ${BRANDING.auditorName}`))).toBe(true);
      expect(flat.some((v) => v.includes(`Autorizó: ${BRANDING.legalRepName}`))).toBe(true);
    }

    const defaultSheets = buildDeliverablesSheets({
      reportsData,
      fiscalData,
      company: COMPANY,
      year: 2026,
      period: 10,
      formatVerticalPct: fmt,
      extendedStatements,
      bankReconciliations,
      agingData,
      mesNombre: 'Octubre',
      includeCoverRatios: true
    });
    expect(defaultSheets).toHaveLength(10);
    for (const sheet of defaultSheets) {
      if (sheet.sheet !== 'Resumen Ejecutivo') {
        expect(cellVal(sheet.data[0]?.[0])).toContain('LIBREPAQ PRO ERP');
      }
    }
  });

  test('2. Excel Día 17 expresa partidas (-) con signo negativo y Balanza no duplica Cargos/Abonos en dos filas', () => {
    const { reportsData, fiscalData } = makeFixture();
    const resicoPf: Company = { ...COMPANY, rfc: 'GALP850101AB1', regimenFiscal: '626 - RESICO' };
    const dia17Pm = buildDia17SheetData(fiscalData, COMPANY, 2026, 10, 'Octubre', BRANDING);
    const csvRows = buildPapelFiscalCsvRows(COMPANY, fiscalData);

    const negRowsExcel = dia17Pm.filter((r) => cellVal(r[0]).startsWith('(-)'));
    expect(negRowsExcel.length).toBeGreaterThanOrEqual(7);
    for (const row of negRowsExcel) {
      const num = Number(cellVal(row[2]));
      expect(num).toBeLessThan(0);
    }
    const csvNegRows = csvRows.filter((r) => String(r[0]).startsWith('(-)'));
    expect(csvNegRows.every((r) => Number(r[2]) < 0)).toBe(true);

    // RESICO PM también debe expresar deducciones en negativo
    const resicoPmFiscal: FiscalWorkpaperResponse = {
      ...fiscalData,
      isrProvisional: { ...fiscalData.isrProvisional, esResico: true }
    };
    const dia17ResicoPm = buildDia17SheetData(resicoPmFiscal, COMPANY, 2026, 10, 'Octubre');
    const dedMesRow = dia17ResicoPm.find((r) => cellVal(r[0]).includes('Deducciones Autorizadas del Mes'));
    expect(Number(cellVal(dedMesRow?.[2]))).toBe(-12_000);
    expect(resicoPf.rfc.length).toBe(13);

    const balanzaRows = buildBalanzaSheetData(reportsData, COMPANY, 2026, 10, 'Octubre', false, BRANDING);
    const sumasRows = balanzaRows.filter((r) => cellVal(r[0]).startsWith('SUMAS IGUALES'));
    expect(sumasRows).toHaveLength(2);
    // Cargos (110_000) solo en fila Deudora (col 6), Abonos (110_000) solo en fila Acreedora (col 7)
    expect(cellVal(sumasRows[0]?.[6])).toBe('110000');
    expect(cellVal(sumasRows[0]?.[7])).toBe('');
    expect(cellVal(sumasRows[1]?.[6])).toBe('');
    expect(cellVal(sumasRows[1]?.[7])).toBe('110000');
  });

  test('3. KPI Efectivo y Bancos (101–103), Amarre CxC/CxP unificado y signo pérdida neta en Cover PDF/SVG', async () => {
    const { reportsData, fiscalData, agingData } = makeFixture();
    // 101 (15k) + 102 custom satGroupCode (85k) + 103 (20k) = 120k
    const expectedCash = 120_000;

    // 3a. XLSX
    const sheets = buildDeliverablesSheets({
      reportsData,
      fiscalData,
      company: COMPANY,
      year: 2026,
      period: 10,
      formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%'),
      includeCoverRatios: true,
      branding: BRANDING,
      ratios: computeExecutiveFinancialRatios(reportsData)
    });
    const coverXlsx = sheets[0]!.data;
    const cashRow = coverXlsx.find((r) => cellVal(r[0]) === 'Efectivo y Bancos (101–103)');
    expect(cashRow).toBeDefined();
    expect(Number(cellVal(cashRow?.[2]))).toBe(expectedCash);

    // 3b. CSV
    let capturedBlob: Blob | null = null;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origDocument = globalThis.document;
    URL.createObjectURL = ((blob: Blob) => {
      capturedBlob = blob;
      return 'blob:r25';
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ click: () => {}, setAttribute: () => {} }),
      body: { appendChild: () => {}, removeChild: () => {} }
    };
    try {
      const ok = exportAllDeliverablesCsv({
        reportsData,
        fiscalData,
        company: COMPANY,
        year: 2026,
        period: 10,
        formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%'),
        includeCoverRatios: true,
        branding: BRANDING
      });
      expect(ok).toBe(true);
      const entries = unzipSync(new Uint8Array(await capturedBlob!.arrayBuffer()));
      const coverCsv = strFromU8(entries['Resumen_Ejecutivo.csv']!);
      expect(coverCsv).toContain('Efectivo y Bancos (101–103)');
      expect(coverCsv).toContain('120000');
      expect(coverCsv).not.toContain('Saldo en Bancos (102)');
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      (globalThis as { document?: unknown }).document = origDocument;
    }

    // 3c. PDF/React Cover con pérdida neta conserva signo negativo
    const lossReports: FinancialStatementsResponse = {
      ...reportsData,
      incomeStatement: {
        ...reportsData.incomeStatement,
        utilidadNeta: -18_500
      }
    };
    const coverHtml = renderToStaticMarkup(
      createElement(DeliverableCoverAndRatiosDoc, {
        company: COMPANY,
        year: 2026,
        period: 10,
        mesNombre: 'Octubre',
        firmName: BRANDING.firmName,
        issuanceDate: '2026-10-31',
        reportsData: lossReports,
        fiscalData,
        auditorName: BRANDING.auditorName,
        auditorCedula: BRANDING.auditorCedula,
        legalRepName: BRANDING.legalRepName,
        legalRepTitle: BRANDING.legalRepTitle
      })
    );
    expect(coverHtml).toContain('Efectivo y Bancos (101–103)');
    expect(coverHtml).toContain('120,000.00');
    expect(coverHtml).toContain('Pérdida Neta');
    expect(coverHtml).toContain('-$18,500.00');

    // 3d. Amarre CxC/CxP con satGroupCode custom (1210-001 -> 105.01, 2110-001 -> 201.01) y Diferencia = Balanza - Auxiliar
    const tieOut = computeCxcCxpBalanzaTieOut(reportsData.trialBalance, agingData);
    const amarreCxc = computeCxcCxpAmarreSummary('CXC', agingData.cxcTotal, reportsData.trialBalance);
    expect(tieOut.balanza105Total).toBe(50_000);
    expect(tieOut.cxcDiff).toBe(5_000); // 50,000 Balanza - 45,000 Auxiliar
    expect(tieOut.cxcDiff).toBe(amarreCxc.diferencia);
    expect(tieOut.balanza201Total).toBe(30_000);
    expect(tieOut.cxpDiff).toBe(0);
  });

  test('4. Resumen Ejecutivo WhatsApp agrega opcionales (Efectivo 101–103, MoM %, CxC/CxP y NIF B-2) manteniendo retrocompatibilidad', () => {
    const { reportsData, fiscalData, extendedStatements, agingData } = makeFixture();
    const prevMonthEr: FinancialStatementsResponse['incomeStatement'] = {
      ...reportsData.incomeStatement,
      periodTotals: {
        ...reportsData.incomeStatement.periodTotals!,
        totalIngresos: 50_000,
        utilidadNeta: 40_000
      }
    };

    const enriched = generateDeliverableSummaryText({
      company: COMPANY,
      year: 2026,
      mesNombre: 'Octubre',
      issuanceCity: BRANDING.issuanceCity,
      issuanceDate: '2026-10-31',
      firmName: BRANDING.firmName,
      auditorName: BRANDING.auditorName,
      auditorCedula: BRANDING.auditorCedula,
      legalRepName: BRANDING.legalRepName,
      legalRepTitle: BRANDING.legalRepTitle,
      reportsData,
      fiscalData,
      formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%'),
      prevMonthEr,
      agingData,
      extendedStatements
    });

    expect(enriched).toContain('Efectivo y Bancos (101–103): $120,000.00');
    expect(enriched).toContain('Var. MoM: +70.0%');
    expect(enriched).toContain('Var. MoM: +50.0%');
    expect(enriched).toContain('Flujo Neto Operación (B-2):');
    expect(enriched).toContain('Cartera CxC (1 doctos):');
    expect(enriched).toContain('Cartera CxP (1 doctos):');

    // Llamada legacy mínima sin nuevos parámetros
    const legacy = generateDeliverableSummaryText({
      company: COMPANY,
      year: 2026,
      mesNombre: 'Octubre',
      issuanceCity: BRANDING.issuanceCity,
      issuanceDate: '2026-10-31',
      firmName: BRANDING.firmName,
      auditorName: BRANDING.auditorName,
      auditorCedula: BRANDING.auditorCedula,
      legalRepName: BRANDING.legalRepName,
      legalRepTitle: BRANDING.legalRepTitle,
      reportsData: { ...reportsData, trialBalance: [] },
      fiscalData: null,
      formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%')
    });
    expect(legacy).not.toContain('Var. MoM:');
    expect(legacy).not.toContain('Flujo Neto Operación');
    expect(legacy).not.toContain('Cartera CxC');
  });

  test('5. Branding borrado explícito (null -> ""), Diario print UUID por movimiento, Toast CSV y Partida Doble 3 pares + satGroupCode', () => {
    // 5a. Branding: row.logo_data_url === null borra logo cacheado en fallback
    const cachedFallback: DeliverableBrandingConfig = {
      ...DEFAULT_DELIVERABLE_CONFIG,
      logoDataUrl: 'data:image/png;base64,OLD_CACHED_LOGO'
    };
    const cleared = mapSupabaseBrandingRow({ firm_name: 'Despacho X', logo_data_url: null }, cachedFallback);
    expect(cleared.logoDataUrl).toBe('');

    const preserved = mapSupabaseBrandingRow({ firm_name: 'Despacho X' }, cachedFallback);
    expect(preserved.logoDataUrl).toBe('data:image/png;base64,OLD_CACHED_LOGO');

    // 5b. Diario HTML print usa m.cfdiUuid || p.cfdiUuid || ''
    const origWindow = globalThis.window;
    let printedHtml = '';
    (globalThis as { window?: unknown }).window = {
      open: () => ({
        document: {
          open: () => {},
          write: (html: string) => {
            printedHtml = html;
          },
          close: () => {}
        },
        focus: () => {},
        print: () => {}
      })
    };
    try {
      const polizas: Poliza[] = [
        {
          id: 'pol_1',
          companyId: COMPANY.id,
          ejercicio: 2026,
          periodo: 10,
          tipo: 'DIARIO',
          folio: 7,
          fecha: '2026-10-15',
          concepto: 'Cobro múltiple',
          cfdiUuid: 'HEADER-UUID-000',
          totalCargos: 100,
          totalAbonos: 100,
          isBalanced: true,
          origin: 'MANUAL',
          createdAt: '2026-10-15T00:00:00Z',
          movements: [
            { id: 'm1', polizaId: 'pol_1', accountId: 'a102', accountCode: '102-01-001', accountName: 'Bancos', referencia: 'R1', concepto: 'Cobro 1', cfdiUuid: 'MOV-UUID-111', cargo: 100, abono: 0 },
            { id: 'm2', polizaId: 'pol_1', accountId: 'a105', accountCode: '105-01-001', accountName: 'Clientes', referencia: 'R2', concepto: 'Cobro 2', cfdiUuid: null, cargo: 0, abono: 100 }
          ]
        }
      ];
      const ok = printDiarioOrAuxiliarReport({
        mode: 'DIARIO',
        company: COMPANY,
        ejercicio: 2026,
        effectiveFrom: 10,
        effectiveTo: 10,
        codeFrom: '100',
        codeTo: '999',
        polizas,
        diarioTotals: { cargos: 100, abonos: 100 },
        auxiliarBlocks: []
      });
      expect(ok).toBe(true);
      expect(printedHtml).toContain('MOV-UUID-111');
      expect(printedHtml).toContain('HEADER-UUID-000');
    } finally {
      (globalThis as { window?: unknown }).window = origWindow;
    }

    // 5c. EstadoResultadosTab tiene toast.success en exportación CSV inline vía useToast()
    const erTabSrc = readReportComponent('src/views/reportes/EstadoResultadosTab.tsx');
    expect(erTabSrc).toContain('toast.success(msg)');
    const qc = new QueryClient();
    const erHtml = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(EstadoResultadosTab, {
            company: COMPANY,
            ejercicio: 2026,
            periodo: 10,
            mesNombre: 'Octubre',
            incomeStatement: makeFixture().reportsData.incomeStatement,
            onSelectAccount: () => {}
          })
        )
      )
    );
    expect(erHtml).toContain('Estado de Resultados Integral');

    // 5d. trialBalanceSummary valida 3 pares sobre cuentas raíz; resolveLedgerAccountId soporta satGroupCode
    const unbalancedInitial: AccountWithBalance[] = [
      makeAcc({ id: 'r1', code: '100-00-000', name: 'ACTIVO', level: 1, isAffectable: false, initialBalanceComputed: 1_000, periodCharges: 500, periodCredits: 0, finalBalance: 1_500 }),
      makeAcc({ id: 'r2', code: '300-00-000', name: 'CAPITAL', type: 'CAPITAL', nature: 'ACREEDORA', level: 1, isAffectable: false, initialBalanceComputed: 800, periodCharges: 0, periodCredits: 500, finalBalance: 1_300 })
    ];
    const tbSummary = computeDashboardTrialBalanceSummary(unbalancedInitial);
    expect(tbSummary.isBalanced).toBe(false);
    expect(tbSummary.totalCargos).toBe(500);
    expect(tbSummary.totalAbonos).toBe(500);
    expect(tbSummary.difference).toBe(200);

    const balancedHierarchical: AccountWithBalance[] = [
      makeAcc({ id: 'root_a', code: '100-00-000', name: 'ACTIVO', level: 1, isAffectable: false, initialBalanceComputed: 5_000, periodCharges: 1_000, periodCredits: 0, finalBalance: 6_000 }),
      makeAcc({ id: 'leaf_a', code: '102-01-001', name: 'Bancos', parentCode: '100-00-000', level: 3, isAffectable: true, initialBalanceComputed: 5_000, periodCharges: 1_000, periodCredits: 0, finalBalance: 6_000 }),
      makeAcc({ id: 'root_c', code: '300-00-000', name: 'CAPITAL', type: 'CAPITAL', nature: 'ACREEDORA', level: 1, isAffectable: false, initialBalanceComputed: 5_000, periodCharges: 0, periodCredits: 1_000, finalBalance: 6_000 }),
      makeAcc({ id: 'leaf_c', code: '301-01-001', name: 'Capital', type: 'CAPITAL', nature: 'ACREEDORA', parentCode: '300-00-000', level: 3, isAffectable: true, initialBalanceComputed: 5_000, periodCharges: 0, periodCredits: 1_000, finalBalance: 6_000 })
    ];
    const okSummary = computeDashboardTrialBalanceSummary(balancedHierarchical);
    expect(okSummary.isBalanced).toBe(true);
    expect(okSummary.totalCargos).toBe(1_000);
    expect(okSummary.difference).toBe(0);

    const customAccounts = [
      { id: 'acc_custom_cash', code: '1110-001', satGroupCode: '102.01', isAffectable: true },
      { id: 'acc_custom_cxc', code: '1210-001', satGroupCode: '105.01', isAffectable: true },
      { id: 'acc_custom_cxp', code: '2110-001', satGroupCode: '201.01', isAffectable: true }
    ];
    expect(resolveLedgerAccountId('comp_demo_102-01-001', customAccounts)).toBe('acc_custom_cash');
    expect(resolveLedgerAccountId('comp_demo_105-00-000', customAccounts)).toBe('acc_custom_cxc');
    expect(resolveLedgerAccountId('comp_demo_201', customAccounts)).toBe('acc_custom_cxp');
  });

  test('6. Invariantes de código: archivos src/ propios <= 350 líneas y 0 `: any` en views/components', () => {
    const ownedSrc = [
      'src/lib/excel-export.ts',
      'src/lib/excel-dia17-sheet.ts',
      'src/lib/excel-extended-sheets.ts',
      'src/lib/excel-bancarios-cxc-sheets.ts',
      'src/lib/excel-deliverable-sheets.ts',
      'src/views/reportes/deliverables/DeliverableCoverAndRatiosDoc.tsx',
      'src/views/reportes/deliverables/DeliverableBancosCxcDoc.tsx',
      'src/views/reportes/deliverables/deliverableCsvExport.ts',
      'src/views/reportes/deliverables/deliverableSummaryText.ts',
      'src/views/reportes/deliverables/useExecutiveDeliverables.ts',
      'src/lib/supabase/supabase-deliverables-branding.ts',
      'src/views/reportes/auxiliaresDiarioExport.ts',
      'src/views/reportes/EstadoResultadosTab.tsx',
      'src/views/dashboard/useDashboardManager.ts',
      'src/lib/services/dashboard.helpers.ts'
    ];
    for (const rel of ownedSrc) {
      const content = readFileSync(resolve(process.cwd(), rel), 'utf8');
      const lines = content.trimEnd().split(/\r?\n/).length;
      expect(lines).toBeLessThanOrEqual(350);
      if (rel.startsWith('src/views/') || rel.startsWith('src/components/')) {
        expect(content).not.toMatch(/:\s*any\b/);
      }
    }
  });
});
