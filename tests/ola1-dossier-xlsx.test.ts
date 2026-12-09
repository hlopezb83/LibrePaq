import { describe, expect, test } from 'bun:test';
import { unzipSync, strFromU8 } from 'fflate';
import { exportAllDeliverablesCsv } from '../src/views/reportes/deliverables/deliverableCsvExport';
import {
  buildBalanceGeneralSheetData,
  buildBalanzaSheetData,
  buildEstadoResultadosSheetData
} from '../src/lib/excel-deliverable-sheets';
import { buildDeliverablesSheets } from '../src/lib/excel-export';
import type { DeliverableBrandingConfig } from '../src/lib/supabase/supabase-deliverables-branding';
import { getSeedAccountsForPreset } from '../src/shared/catalogs/base-accounts.seed';
import { computeExecutiveFinancialRatios } from '../src/shared/engine/financial-ratios.engine';
import { computeFinancialStatementsData } from '../src/shared/engine/financial-reports.engine';
import type { AccountWithBalance, Company, FiscalWorkpaperResponse } from '../src/shared/types';

const COMPANY: Company = {
  id: 'comp_ola1_dossier',
  name: 'COMERCIALIZADORA DEL NORTE S.A. DE C.V.',
  rfc: 'CNO210101AB1',
  regimenFiscal: '601 - General de Ley Personas Morales',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00.000Z'
};

const BRANDING: DeliverableBrandingConfig = {
  firmName: 'DESPACHO GARZA & ASOCIADOS S.C.',
  preparerName: 'C.P. Luis Hernández',
  auditorName: 'C.P.C. Laura Méndez',
  auditorCedula: 'Céd. Prof. 9988771',
  legalRepName: 'Lic. Roberto Garza',
  legalRepTitle: 'Director General',
  issuanceCity: 'Monterrey, N.L.',
  logoDataUrl: '',
  accountantNotes: 'Cifras conciliadas contra Bóveda CFDI 4.0 y Papel Día 17.'
};

function makeSeedCatalog(companyId = COMPANY.id): AccountWithBalance[] {
  return getSeedAccountsForPreset('SAT_STANDARD').map((a) => ({
    ...a,
    id: `${companyId}_${a.code}`,
    companyId,
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0
  }));
}

function makeFixture() {
  const catalog = makeSeedCatalog();
  const movs = [
    { account_id: `${COMPANY.id}_102-01-001`, cargo: 116_000, abono: 0, polizas: { company_id: COMPANY.id, ejercicio: 2026, periodo: 10 } },
    { account_id: `${COMPANY.id}_401-01-001`, cargo: 0, abono: 100_000, polizas: { company_id: COMPANY.id, ejercicio: 2026, periodo: 10 } },
    { account_id: `${COMPANY.id}_208-01-001`, cargo: 0, abono: 16_000, polizas: { company_id: COMPANY.id, ejercicio: 2026, periodo: 10 } },
    { account_id: `${COMPANY.id}_501-01-001`, cargo: 40_000, abono: 0, polizas: { company_id: COMPANY.id, ejercicio: 2026, periodo: 10 } },
    { account_id: `${COMPANY.id}_115-01-001`, cargo: 0, abono: 40_000, polizas: { company_id: COMPANY.id, ejercicio: 2026, periodo: 10 } }
  ];
  const reportsData = computeFinancialStatementsData(COMPANY, catalog, movs, 2026, 10);
  const fiscalData: FiscalWorkpaperResponse = {
    company: COMPANY,
    ejercicio: 2026,
    periodo: 10,
    parameters: {
      companyId: COMPANY.id,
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
      ingresosPeriodo: 100_000,
      ingresosAcumuladosEjercicio: 100_000,
      deduccionesAutorizadasPeriodo: 0,
      coeficienteUtilidadAplicado: 0.2,
      utilidadFiscalEstimada: 20_000,
      perdidasFiscalesAplicadas: 0,
      baseGravableIsr: 20_000,
      tasaIsrPct: 30,
      isrCausado: 6_000,
      pagosProvisionalesPrevios: 0,
      isrRetenidoPeriodo: 0,
      isrNetoAPagar: 6_000
    },
    ivaDefinitivo: {
      actosGravadosCobrado16: 100_000,
      ivaTrasladadoCobrado: 16_000,
      ivaAcreditablePagado: 4_000,
      ivaRetenidoPorPagar: 0,
      ivaRetenidoAcreditable: 0,
      saldoFavorIvaAcreditable: 0,
      ivaNetoAPagar: 12_000,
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
      isrProvisionalAPagar: 6_000,
      ivaDefinitivoAPagar: 12_000,
      retencionesIsrPorEnterar: 0,
      retencionesIvaPorEnterar: 0,
      totalEstimadoDia17: 18_000
    }
  };
  return { reportsData, fiscalData };
}

const cellVal = (c: unknown): string =>
  typeof c === 'object' && c !== null && 'value' in c
    ? String((c as { value?: unknown }).value ?? '')
    : String(c ?? '');

describe('P0-8 Dossier Excel/ZIP Cover, KPIs, Ratios, Notes & Branding', () => {
  test('1. buildDeliverablesSheets prepends Resumen Ejecutivo when includeCoverRatios is true', () => {
    const { reportsData, fiscalData } = makeFixture();
    const ratios = computeExecutiveFinancialRatios(reportsData);

    const sheets = buildDeliverablesSheets({
      reportsData,
      fiscalData,
      company: COMPANY,
      year: 2026,
      period: 10,
      formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%'),
      mesNombre: 'Octubre',
      includeCoverRatios: true,
      branding: BRANDING,
      kpis: { obligacionDia17: 18_000 },
      ratios
    });

    expect(sheets[0]?.sheet).toBe('Resumen Ejecutivo');
    const flat = sheets[0]!.data.flat().map(cellVal);

    expect(flat.some((v) => v.includes(BRANDING.firmName))).toBe(true);
    expect(flat.some((v) => v.includes(COMPANY.name))).toBe(true);
    expect(flat.some((v) => v.includes(COMPANY.rfc))).toBe(true);
    expect(flat.some((v) => v.includes('Obligación SAT Día 17'))).toBe(true);
    expect(flat.some((v) => v === '18000')).toBe(true);

    // 9 NIF A-3 ratios
    for (const ratioName of [
      'Razón de Liquidez (Circulante)',
      'Prueba Ácida',
      'Capital de Trabajo Neto',
      'Nivel de Endeudamiento',
      'Apalancamiento Financiero',
      'Margen Bruto (NIF B-3)',
      'Margen Operativo (NIF B-3)',
      'Margen Neto (NIF B-3)',
      'Rendimiento s/Capital (ROE)'
    ]) {
      expect(flat).toContain(ratioName);
    }

    expect(flat).toContain(BRANDING.accountantNotes);
    expect(flat.some((v) => v.includes(BRANDING.preparerName))).toBe(true);
    expect(flat.some((v) => v.includes(BRANDING.auditorName))).toBe(true);
    expect(flat.some((v) => v.includes(BRANDING.legalRepName))).toBe(true);
  });

  test('2. buildDeliverablesSheets omits Resumen Ejecutivo when includeCoverRatios is false or omitted', () => {
    const { reportsData, fiscalData } = makeFixture();
    const sheets = buildDeliverablesSheets({
      reportsData,
      fiscalData,
      company: COMPANY,
      year: 2026,
      period: 10,
      formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%')
    });
    expect(sheets.some((s) => s.sheet === 'Resumen Ejecutivo')).toBe(false);
    expect(sheets[0]?.sheet).toBe('Balanza');
  });

  test('3. excel-deliverable-sheets replaces LIBREPAQ PRO ERP with branding.firmName and appends signature footer', () => {
    const { reportsData } = makeFixture();
    const fmt = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%');

    const balanzaBranded = buildBalanzaSheetData(reportsData, COMPANY, 2026, 10, 'Octubre', false, BRANDING);
    const erBranded = buildEstadoResultadosSheetData(reportsData, COMPANY, 2026, 10, 'Octubre', fmt, false, null, BRANDING);
    const bgBranded = buildBalanceGeneralSheetData(reportsData, COMPANY, 2026, 10, 'Octubre', false, BRANDING);

    for (const data of [balanzaBranded, erBranded, bgBranded]) {
      expect(cellVal(data[0]?.[0])).toContain(BRANDING.firmName);
      expect(cellVal(data[0]?.[0])).not.toContain('LIBREPAQ PRO ERP');
      const flat = data.flat().map(cellVal);
      expect(flat.some((v) => v.includes(`Elaboró: ${BRANDING.preparerName}`))).toBe(true);
      expect(flat.some((v) => v.includes(`Revisó / Dictaminó: ${BRANDING.auditorName}`))).toBe(true);
      expect(flat.some((v) => v.includes(`Autorizó: ${BRANDING.legalRepName}`))).toBe(true);
    }

    const balanzaDefault = buildBalanzaSheetData(reportsData, COMPANY, 2026, 10, 'Octubre', false);
    expect(cellVal(balanzaDefault[0]?.[0])).toContain('LIBREPAQ PRO ERP');
  });

  test('4. exportAllDeliverablesCsv includes Resumen_Ejecutivo.csv when includeCoverRatios is true', async () => {
    const { reportsData, fiscalData } = makeFixture();
    const ratios = computeExecutiveFinancialRatios(reportsData);
    let capturedBlob: Blob | null = null;

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origDocument = globalThis.document;

    URL.createObjectURL = ((blob: Blob) => {
      capturedBlob = blob;
      return 'blob:test';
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
        branding: BRANDING,
        ratios
      });
      expect(ok).toBe(true);
      expect(capturedBlob).not.toBeNull();

      const buf = new Uint8Array(await capturedBlob!.arrayBuffer());
      const entries = unzipSync(buf);
      expect(Object.keys(entries)).toContain('Resumen_Ejecutivo.csv');
      const coverCsv = strFromU8(entries['Resumen_Ejecutivo.csv']!);
      expect(coverCsv).toContain(BRANDING.firmName);
      expect(coverCsv).toContain('Razón de Liquidez (Circulante)');
      expect(coverCsv).toContain('Rendimiento s/Capital (ROE)');
      expect(coverCsv).toContain(BRANDING.accountantNotes);
      expect(coverCsv).toContain(BRANDING.auditorName);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });
});
