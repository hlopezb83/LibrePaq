import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { computeCashBasisFiscalSummary } from '../src/shared/engine/cash-basis-fiscal.engine';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import { resolveOpenUsdPpdCfdis } from '../src/shared/engine/fiscal-trial-balance.helper';
import { resolveDisposalMedioMonth } from '../src/shared/engine/fixed-assets-disposal';
import { computePayrollExtendedAmarre } from '../src/shared/engine/payroll-summary.engine';
import {
  checkSubsidioCausadoTope2026,
  parseNominaCfdiMetrics,
  SUBSIDIO_EMPLEO_TOPE_ENE_2026,
  SUBSIDIO_EMPLEO_TOPE_MENSUAL_2026
} from '../src/shared/engine/payroll-summary-helpers';
import { buildSatDypCasillas, formatSatDypWorkpaperText } from '../src/shared/engine/sat-dyp-formatter';
import { buildSatAnexo24Xml } from '../src/shared/sat-anexo24';
import { buildBankPaymentNode, resolveMovementCounterpart } from '../src/shared/sat-anexo24-payments';
import { validateAnexo24XmlXsd } from '../src/shared/sat-anexo24-zip';
import type {
  AccountWithBalance,
  CfdiDocument,
  Company,
  FiscalWorkpaperResponse,
  Poliza,
  ThirdPartyRecord
} from '../src/shared/types';
import { NominaSubsidioAlertsBanner } from '../src/views/fiscal-bancos/NominaKpiAmarreSection';
import { PapelDia17IvaCard } from '../src/views/fiscal-bancos/PapelDia17Cards';
import { ResicoCashBasisBanner } from '../src/views/fiscal-bancos/ResicoCashBasisBanner';

const ROOT = join(import.meta.dir, '..');

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp_r25',
    rfc: 'EMP260101AA1',
    name: 'Empresa R25 SA de CV',
    regimenFiscal: '626',
    codigoPostal: '06700',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2026,
    currentPeriod: 5,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi_r25',
    companyId: 'comp_r25',
    uuid: 'AAAA1111-1111-4111-8111-111111111111',
    fecha: '2026-05-15',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'PROV010101AA1',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'EMP260101AA1',
    receptorNombre: 'Empresa R25 SA de CV',
    conceptoPrincipal: 'Servicios profesionales',
    claveProdServ: '81112100',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 10_000,
    descuento: 0,
    ivaTrasladado: 1_600,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 11_600,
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

function makeTp(overrides: Partial<ThirdPartyRecord> = {}): ThirdPartyRecord {
  return {
    id: 'tp_1',
    companyId: 'comp_r25',
    rfc: 'PROV010101AA1',
    nombre: 'Proveedor Uno',
    rol: 'PROVEEDOR',
    cuentaOperacionCode: '601-01-001',
    cuentaContrapartidaCode: '201-01-001',
    tipoTerceroDiot: '04',
    tipoOperacionDiot: '85',
    tasaIvaDefault: 16,
    estatus69B: 'LIMPIO',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

describe('Ronda 25 Ola 1 — Cumplimiento SAT 2026 Avanzado', () => {
  it('1. EFOS 69-B PRESUNTO y DEFINITIVO emiten warning en Día 17 y DIOT distinguiendo severidad', () => {
    const company = makeCompany();
    const cfdiPresunto = makeCfdi({
      id: 'c_pres',
      uuid: '11111111-1111-4111-8111-111111111111',
      emisorRfc: 'PRES010101AA1',
      emisorNombre: 'Presunto SA',
      validacionEfos: '100'
    });
    const cfdiDefinitivo = makeCfdi({
      id: 'c_def',
      uuid: '22222222-2222-4222-8222-222222222222',
      emisorRfc: 'DEFI010101AA1',
      emisorNombre: 'Definitivo SA'
    });
    const thirdParties: ThirdPartyRecord[] = [
      makeTp({ id: 'tp_p', rfc: 'PRES010101AA1', nombre: 'Presunto SA', estatus69B: 'PRESUNTO_EFOS' }),
      makeTp({ id: 'tp_d', rfc: 'DEFI010101AA1', nombre: 'Definitivo SA', estatus69B: 'DEFINITIVO_EFOS' })
    ];

    const cash = computeCashBasisFiscalSummary({
      company,
      ejercicio: 2026,
      periodo: 5,
      cfdis: [cfdiPresunto, cfdiDefinitivo],
      polizaIdsInPeriod: new Set(['pol_1']),
      thirdParties
    });
    expect(cash.efos69bWarnings).toHaveLength(2);
    const wPres = cash.efos69bWarnings.find((w) => w.rfc === 'PRES010101AA1');
    const wDef = cash.efos69bWarnings.find((w) => w.rfc === 'DEFI010101AA1');
    expect(wPres?.severity).toBe('PRESUNTO');
    expect(wPres?.message).toContain('PRESUNTO');
    expect(wDef?.severity).toBe('DEFINITIVO');
    expect(wDef?.message).toContain('DEFINITIVO');

    const diot = computeDiotReportData({
      company,
      ejercicio: 2026,
      periodo: 5,
      cfdis: [cfdiPresunto, cfdiDefinitivo],
      polizaIdsInPeriod: new Set(['pol_1']),
      trialBalance: [],
      thirdParties
    });
    const diotPres = diot.validationWarnings.find((w) => w.rfc === 'PRES010101AA1');
    const diotDef = diot.validationWarnings.find((w) => w.rfc === 'DEFI010101AA1');
    expect(diotPres?.message).toContain('EFOS PRESUNTO');
    expect(diotDef?.message).toContain('EFOS DEFINITIVO');
  });

  it('2a. DIOT Global (tipoTercero=15) consolida múltiples proveedores en una sola línea 15|87|XAXX010101000', () => {
    const company = makeCompany();
    const cfdis: CfdiDocument[] = [
      makeCfdi({
        id: 'g1',
        uuid: 'AAAA0001-1111-4111-8111-111111111111',
        emisorRfc: 'GPRO010101AA1',
        emisorNombre: 'Proveedor Global 1',
        subtotal: 1_000,
        ivaTrasladado: 160,
        total: 1_160
      }),
      makeCfdi({
        id: 'g2',
        uuid: 'AAAA0002-1111-4111-8111-111111111111',
        emisorRfc: 'GPRO020202BB2',
        emisorNombre: 'Proveedor Global 2',
        subtotal: 2_000,
        ivaTrasladado: 320,
        total: 2_320
      })
    ];
    const thirdParties: ThirdPartyRecord[] = [
      makeTp({ id: 'tp_g1', rfc: 'GPRO010101AA1', nombre: 'Proveedor Global 1', tipoTerceroDiot: '15' }),
      makeTp({ id: 'tp_g2', rfc: 'GPRO020202BB2', nombre: 'Proveedor Global 2', tipoTerceroDiot: '15' })
    ];

    const diot = computeDiotReportData({
      company,
      ejercicio: 2026,
      periodo: 5,
      cfdis,
      polizaIdsInPeriod: new Set(['pol_1']),
      trialBalance: [],
      thirdParties
    });
    expect(diot.rows).toHaveLength(1);
    expect(diot.rows[0]?.rfc).toBe('XAXX010101000');
    expect(diot.rows[0]?.tipoTercero).toBe('15');
    expect(String(diot.rows[0]?.tipoOperacion)).toBe('87');
    expect(diot.rows[0]?.actosPagados16).toBe(3_000);
    expect(diot.rows[0]?.ivaAcreditable16).toBe(480);
    expect(diot.rows[0]?.cfdiCount).toBe(2);
    expect(diot.rows[0]?.batchLine.startsWith('15|87|XAXX010101000|')).toBe(true);
  });

  it('2b. DIOT rama legacy REP (P sin relatedDocs pero con uuidRelacionado) no anula Notas de Crédito (Tipo E)', () => {
    const company = makeCompany();
    const ppd1 = 'BBBB1111-1111-4111-8111-111111111111';
    const ppd2 = 'BBBB2222-2222-4222-8222-222222222222';
    const cfdis: CfdiDocument[] = [
      makeCfdi({
        id: 'ppd1',
        uuid: ppd1,
        metodoPago: 'PPD',
        formaPago: '99',
        subtotal: 5_000,
        ivaTrasladado: 800,
        total: 5_800
      }),
      makeCfdi({
        id: 'rep_legacy',
        uuid: 'CCCC3333-3333-4333-8333-333333333333',
        tipoComprobante: 'P',
        fechaPago: '2026-05-18',
        subtotal: 10_000,
        ivaTrasladado: 1_600,
        total: 11_600,
        uuidRelacionado: `${ppd1}, ${ppd2}`,
        relatedDocs: null
      }),
      makeCfdi({
        id: 'nc_e',
        uuid: 'DDDD4444-4444-4444-8444-444444444444',
        tipoComprobante: 'E',
        metodoPago: 'PUE',
        subtotal: 1_000,
        ivaTrasladado: 160,
        total: 1_160,
        uuidRelacionado: ppd1
      })
    ];

    const polizaIds = new Set(['pol_1']);
    const diot = computeDiotReportData({
      company,
      ejercicio: 2026,
      periodo: 5,
      cfdis,
      polizaIdsInPeriod: polizaIds,
      trialBalance: []
    });
    const cash = computeCashBasisFiscalSummary({
      company,
      ejercicio: 2026,
      periodo: 5,
      cfdis,
      polizaIdsInPeriod: polizaIds
    });
    // REP 1,600 - NC 160 = 1,440 (5,800 por UUID pagado cubre la NC de 1,160)
    expect(diot.totals.ivaAcreditable16).toBe(1_440);
    expect(diot.totals.ivaAcreditable16).toBeCloseTo(cash.ivaAcreditablePagadoPeriodo, 2);
  });

  it('3. Nómina exenta en RESICO PM / PF 612 aplica TotalGravado + TotalExento*0.53 y excluye OtroPago != 002, conservando fallback sin XML', () => {
    const companyPm = makeCompany({ rfc: 'RPM260101AA1', regimenFiscal: '626' });
    const xmlEstructurado = `
      <cfdi:Comprobante>
        <nomina12:Nomina TotalPercepciones="12000.00" TotalOtrosPagos="500.00">
          <nomina12:Percepciones TotalGravado="10000.00" TotalExento="2000.00" />
          <nomina12:OtrosPagos>
            <nomina12:OtroPago TipoOtroPago="002" Importe="200.00" />
            <nomina12:OtroPago TipoOtroPago="001" Importe="300.00" />
          </nomina12:OtrosPagos>
        </nomina12:Nomina>
      </cfdi:Comprobante>`;
    const nomStructured = makeCfdi({
      id: 'nom_struct',
      uuid: 'NNNN1111-1111-4111-8111-111111111111',
      tipoComprobante: 'N',
      direction: 'EMITIDO',
      fecha: '2026-05-15',
      fechaPago: '2026-05-15',
      subtotal: 12_500, // 12,000 percepciones + 500 otros pagos
      isrRetenido: 1_000,
      total: 11_500,
      xmlRaw: xmlEstructurado
    });

    const cashStruct = computeCashBasisFiscalSummary({
      company: companyPm,
      ejercicio: 2026,
      periodo: 5,
      cfdis: [nomStructured]
    });
    // 10,000 + 2,000 * 0.53 = 11,060 (excluye 002=200 y 001=300)
    expect(cashStruct.deduccionesPeriodo).toBe(11_060);

    // Solo TotalPercepciones sin TotalGravado/TotalExento excluye OtroPago != 002 y 002
    const nomSoloPercep = makeCfdi({
      id: 'nom_percep',
      uuid: 'NNNN2222-2222-4222-8222-222222222222',
      tipoComprobante: 'N',
      direction: 'EMITIDO',
      fecha: '2026-05-15',
      fechaPago: '2026-05-15',
      subtotal: 10_500,
      isrRetenido: 800,
      total: 9_700,
      xmlRaw: '<cfdi:Comprobante><nomina12:Nomina TotalPercepciones="10000.00" TotalOtrosPagos="500.00"><nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="001" Importe="500.00"/></nomina12:OtrosPagos></nomina12:Nomina></cfdi:Comprobante>'
    });
    const cashPercep = computeCashBasisFiscalSummary({
      company: companyPm,
      ejercicio: 2026,
      periodo: 5,
      cfdis: [nomSoloPercep]
    });
    expect(cashPercep.deduccionesPeriodo).toBe(10_000);

    // Fallback sintético sin nodos/atributos de percepción conserva subtotal - subsidio(002)
    const nomFallback = makeCfdi({
      id: 'nom_fb',
      uuid: 'NNNN3333-3333-4333-8333-333333333333',
      tipoComprobante: 'N',
      direction: 'EMITIDO',
      fecha: '2026-05-15',
      fechaPago: '2026-05-15',
      subtotal: 10_800,
      isrRetenido: 500,
      total: 10_300,
      xmlRaw: '<cfdi:Comprobante><nomina12:Nomina TotalOtrosPagos="800.00"><nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="002" Importe="800.00"/></nomina12:OtrosPagos></nomina12:Nomina></cfdi:Comprobante>'
    });
    const cashFallback = computeCashBasisFiscalSummary({
      company: companyPm,
      ejercicio: 2026,
      periodo: 5,
      cfdis: [nomFallback]
    });
    expect(cashFallback.deduccionesPeriodo).toBe(10_000);
  });

  it('4. Subsidio al Empleo Ene 2026 ($536.21) vs Feb-Dic 2026 ($535.65) y AlertBanner en NominaKpiAmarreSection', () => {
    expect(SUBSIDIO_EMPLEO_TOPE_ENE_2026).toBe(536.21);
    expect(SUBSIDIO_EMPLEO_TOPE_MENSUAL_2026).toBe(535.65);

    expect(checkSubsidioCausadoTope2026(536.0, 2026, 1).exceedsCap).toBe(false);
    expect(checkSubsidioCausadoTope2026(536.21, 2026, 1).cap).toBe(536.21);
    expect(checkSubsidioCausadoTope2026(536.22, 2026, 1).exceedsCap).toBe(true);
    expect(checkSubsidioCausadoTope2026(536.0, 2026, 2).exceedsCap).toBe(true);
    expect(checkSubsidioCausadoTope2026(535.65, 2026, 2).exceedsCap).toBe(false);

    const curp = 'CURP850101HDFRXX01';
    const makeNom = (fechaPago: string, subCausado: number) =>
      makeCfdi({
        id: `n_${fechaPago}`,
        uuid: `NNNN-${fechaPago}-4111-8111-111111111111`,
        tipoComprobante: 'N',
        direction: 'EMITIDO',
        fecha: fechaPago,
        fechaPago,
        receptorRfc: 'LOPH850101XX1',
        receptorNombre: 'Juan Perez',
        subtotal: 5_000,
        ivaTrasladado: 0,
        total: 5_000,
        xmlRaw: `<nomina12:Nomina TipoNomina="O" NumDiasPagados="15"><nomina12:Receptor Curp="${curp}" /><nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="002" Importe="0.00"><nomina12:SubsidioAlEmpleo SubsidioCausado="${subCausado.toFixed(2)}" /></nomina12:OtroPago></nomina12:OtrosPagos></nomina12:Nomina>`
      });

    const mEne = parseNominaCfdiMetrics(makeNom('2026-01-15', 536.0));
    expect(mEne.subsidioAlert).toBeNull();
    const mFeb = parseNominaCfdiMetrics(makeNom('2026-02-15', 536.0));
    expect(mFeb.subsidioAlert).toContain('535.65');

    const amarreEneOk = computePayrollExtendedAmarre({
      cfdis: [makeNom('2026-01-15', 536.0)],
      trialBalance: [],
      ejercicio: 2026,
      periodo: 1
    });
    expect(amarreEneOk.subsidioAlerts).toHaveLength(0);

    const amarreFebExcede = computePayrollExtendedAmarre({
      cfdis: [makeNom('2026-02-15', 536.0)],
      trialBalance: [],
      ejercicio: 2026,
      periodo: 2
    });
    expect(amarreFebExcede.subsidioAlerts).toHaveLength(1);
    expect(amarreFebExcede.subsidioAlerts[0]?.topeMensual).toBe(535.65);

    const html = renderToStaticMarkup(
      React.createElement(NominaSubsidioAlertsBanner, { alerts: amarreFebExcede.subsidioAlerts })
    );
    expect(html).toContain('Alerta Subsidio al Empleo');
    expect(html).toContain(curp);
    expect(html).toContain('535.65');

    const nomSectionSrc = readFileSync(join(ROOT, 'src/views/fiscal-bancos/NominaKpiAmarreSection.tsx'), 'utf8');
    expect(nomSectionSrc).toContain('NominaSubsidioAlertsBanner');
    expect(nomSectionSrc).toContain('extendedAmarre?.subsidioAlerts');
  });

  it('5. Fluctuación USD usa fechaPago, INPC baja alineado y baseNoObjeto visible en ivaBreakdown/DyP/Banner', () => {
    // 5a: resolveOpenUsdPpdCfdis usa fechaPago para REP (P)
    const usdInvUuid = 'UUUU1111-1111-4111-8111-111111111111';
    const usdInv = makeCfdi({
      id: 'usd_i',
      uuid: usdInvUuid,
      fecha: '2026-01-10',
      moneda: 'USD',
      tipoCambio: 20,
      metodoPago: 'PPD',
      formaPago: '99',
      subtotal: 1_000,
      ivaTrasladado: 0,
      total: 1_000
    });
    const repTimbradoEnFebPagadoEnEne = makeCfdi({
      id: 'usd_p',
      uuid: 'UUUU2222-2222-4222-8222-222222222222',
      tipoComprobante: 'P',
      fecha: '2026-02-02',
      fechaPago: '2026-01-31',
      moneda: 'XXX',
      tipoCambio: 1,
      relatedDocs: [
        {
          idDocumento: usdInvUuid,
          numParcialidad: 1,
          impSaldoAnt: 1_000,
          impPagado: 1_000,
          impSaldoInsoluto: 0,
          monedaDr: 'USD',
          equivalenciaDr: 1,
          pagoMoneda: 'USD',
          pagoTipoCambio: 20
        }
      ]
    });
    expect(resolveOpenUsdPpdCfdis([usdInv, repTimbradoEnFebPagadoEnEne], 2026, 1)).toHaveLength(0);

    // 5b: resolveDisposalMedioMonth alineado a meses completos previos a bajaMonth
    expect(resolveDisposalMedioMonth('2024-03-01', 2026, 12)).toBe(5);
    expect(resolveDisposalMedioMonth('2026-08-10', 2026, 10)).toBe(9);
    expect(resolveDisposalMedioMonth('2026-08-10', 2026, 8)).toBe(8);

    // 5c: baseNoObjeto en ivaBreakdown, sat-dyp-formatter y ResicoCashBasisBanner
    const company = makeCompany();
    const cfdiGrav = makeCfdi({
      id: 'e_16',
      uuid: 'EEEE1111-1111-4111-8111-111111111111',
      direction: 'EMITIDO',
      subtotal: 8_000,
      ivaTrasladado: 1_280,
      total: 9_280
    });
    const cfdiNoObj = makeCfdi({
      id: 'e_no',
      uuid: 'EEEE2222-2222-4222-8222-222222222222',
      direction: 'EMITIDO',
      subtotal: 2_000,
      ivaTrasladado: 0,
      total: 2_000,
      taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 0, baseExento: 0, baseNoObjeto: 2_000, ieps: 0, objetoImp: '01' }
    });
    const cash = computeCashBasisFiscalSummary({
      company,
      ejercicio: 2026,
      periodo: 5,
      cfdis: [cfdiGrav, cfdiNoObj]
    });
    expect(cash.ivaBreakdown.baseNoObjeto).toBe(2_000);
    expect(cash.ivaBreakdown.prorationFactor).toBe(0.8);

    const wpMock = {
      company,
      ejercicio: 2026,
      periodo: 5,
      parameters: { companyId: company.id, ejercicio: 2026, coeficienteUtilidad: 0, perdidasFiscalesPendientes: 0, pagosProvisionalesAnteriores: 0, saldoFavorIvaAnterior: 0, tipoCambioDofCierre: 20 },
      isrProvisional: { regimenClave: '626', esResico: true, ingresosPeriodo: 10_000, ingresosAcumuladosEjercicio: 10_000, deduccionesAutorizadasPeriodo: 0, coeficienteUtilidadAplicado: 0, utilidadFiscalEstimada: 10_000, perdidasFiscalesAplicadas: 0, baseGravableIsr: 10_000, tasaIsrPct: 1, isrCausado: 100, pagosProvisionalesPrevios: 0, isrRetenidoPeriodo: 0, isrNetoAPagar: 100 },
      ivaDefinitivo: { actosGravadosCobrado16: 8_000, ivaTrasladadoCobrado: 1_280, ivaAcreditablePagado: 0, ivaRetenidoPorPagar: 0, saldoFavorIvaAcreditable: 0, ivaNetoAPagar: 1_280, saldoFavorIvaRemanente: 0 },
      fluctuacionCambiaria: { cfdisUsdCount: 0, saldoMonedaExtranjeraUsd: 0, tipoCambioPromedioRegistro: 1, tipoCambioDofCierre: 20, valuacionLibrosMxn: 0, valuacionCierreDofMxn: 0, diferenciaCambiariaMxn: 0, tipoDiferencia: 'SIN_CAMBIO' },
      resumenLineaCapturaSat: { isrProvisionalAPagar: 100, ivaDefinitivoAPagar: 1_280, retencionesIsrPorEnterar: 0, retencionesIvaPorEnterar: 0, totalEstimadoDia17: 1_380 },
      ivaBreakdown: cash.ivaBreakdown,
      cashBasisSummary: cash.cashBasisSummary,
      resicoThresholdAlert: cash.resicoThresholdAlert
    } as FiscalWorkpaperResponse;

    const casillas = buildSatDypCasillas(wpMock, 2026, 5);
    const noObjCasilla = casillas.find((c) => c.id === 'iva-bnoobj');
    expect(noObjCasilla?.valuePesos).toBe(2_000);
    const dypTxt = formatSatDypWorkpaperText(wpMock, 2026, 5);
    expect(dypTxt).toContain('No Objeto');
    const bannerHtml = renderToStaticMarkup(React.createElement(ResicoCashBasisBanner, { workpaper: wpMock }));
    expect(bannerHtml).toContain('Base No Objeto');
    const ivaDetail = renderToStaticMarkup(React.createElement(PapelDia17IvaCard, { workpaper: wpMock }));
    expect(ivaDetail).toContain('IVA Trasladado Cobrado');
    expect(ivaDetail).toContain('1,280.00');
  });

  it('6. Anexo 24 v1.3: CodAgrup contra SAT_GROUP_CODES, bancos por satGroupCode 102 y sin Moneda USD sobre monto MXN', () => {
    const ctBadXml = `<?xml version="1.0" encoding="UTF-8"?>
<catalogocuentas:Catalogo Version="1.3" RFC="EMP260101AA1" Mes="05" Anio="2026">
  <catalogocuentas:Ctas CodAgrup="999.99" NumCta="999-01-001" Desc="Inexistente" Nivel="3" Natur="D"/>
</catalogocuentas:Catalogo>`;
    const valBad = validateAnexo24XmlXsd('catalogo', ctBadXml);
    expect(valBad.isValid).toBe(false);
    expect(valBad.errors.some((e) => e.includes('"999.99"'))).toBe(true);

    const ctOkXml = `<?xml version="1.0" encoding="UTF-8"?>
<catalogocuentas:Catalogo Version="1.3" RFC="EMP260101AA1" Mes="05" Anio="2026">
  <catalogocuentas:Ctas CodAgrup="102.01" NumCta="1110-001" Desc="Banco Custom" Nivel="3" Natur="D"/>
</catalogocuentas:Catalogo>`;
    expect(validateAnexo24XmlXsd('catalogo', ctOkXml).isValid).toBe(true);

    // Detección de cuenta bancaria en PL.xml por satGroupCode="102.01" aunque NumCta sea "1110-001", y sin Moneda="USD" sobre Monto MXN
    const company = makeCompany();
    const uuidUsd = '12345678-1234-4234-8234-123456789012';
    const customBankAcc: AccountWithBalance = {
      id: 'acc_custom_bank',
      companyId: company.id,
      code: '1110-001',
      name: 'Banco BBVA Custom',
      parentCode: null,
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '102.01',
      currency: 'MXN',
      initialBalance: 0,
      initialBalanceComputed: 0,
      periodCharges: 0,
      periodCredits: 1_750,
      finalBalance: -1_750
    };
    const poliza: Poliza = {
      id: 'pol_usd',
      companyId: company.id,
      tipo: 'EGRESO',
      folio: 10,
      fecha: '2026-05-20',
      ejercicio: 2026,
      periodo: 5,
      concepto: 'Pago transferencia USD',
      cfdiUuid: uuidUsd,
      origin: 'MANUAL',
      totalCargos: 1_750,
      totalAbonos: 1_750,
      isBalanced: true,
      createdAt: '2026-05-20',
      movements: [
        {
          id: 'm_gasto',
          polizaId: 'pol_usd',
          accountId: 'acc_gasto',
          accountCode: '601-01-001',
          accountName: 'Gastos',
          referencia: 'F-1',
          concepto: 'Servicio USD',
          cargo: 1_750,
          abono: 0,
          cfdiUuid: uuidUsd,
          rfcContraparte: 'PROV010101AA1'
        },
        {
          id: 'm_bank',
          polizaId: 'pol_usd',
          accountId: 'acc_custom_bank',
          accountCode: '1110-001',
          accountName: 'Banco BBVA Custom',
          referencia: 'SPEI-1',
          concepto: 'SPEI proveedor USD',
          cargo: 0,
          abono: 1_750,
          cfdiUuid: uuidUsd,
          rfcContraparte: 'PROV010101AA1',
          cfdiMoneda: 'USD',
          cfdiTipoCambio: 17.5,
          paymentMethodSat: '03',
          accountOri: '012180001122334455',
          bankCodeOri: '012',
          accountDest: '002180012345678901',
          bankCodeDest: '002'
        }
      ]
    };

    const cfdiLookup = new Map([[uuidUsd, { total: 100, rfcContraparte: 'PROV010101AA1', moneda: 'USD', tipoCambio: 17.5 }]]);
    const pl = buildSatAnexo24Xml(company, 2026, 5, 'polizas', [customBankAcc], [poliza], {
      tipoSolicitud: 'AF',
      numOrden: 'ABC1234567/01',
      cfdiLookup
    });

    expect(pl.xml).toContain('<PLZ:CompNal UUID_CFDI="12345678-1234-4234-8234-123456789012" RFC="PROV010101AA1" MontoTotal="1750.00" Moneda="USD" TipCamb="17.5000"/>');
    expect(pl.xml).toContain('<PLZ:Transferencia ');
    const transferMatch = /<PLZ:Transferencia[^>]+>/.exec(pl.xml)?.[0] ?? '';
    expect(transferMatch).toContain('Monto="1750.00"');
    expect(transferMatch).not.toContain('Moneda="USD"');
    expect(transferMatch).not.toContain('TipCamb=');

    const directNode = buildBankPaymentNode(
      '2026-05-20',
      poliza,
      poliza.movements[1]!,
      'PROV010101AA1',
      resolveMovementCounterpart(company.rfc, poliza, poliza.movements[1]!, { cfdiLookup }).fxAttrs,
      cfdiLookup.get(uuidUsd),
      '102.01'
    );
    expect(directNode).toContain('<PLZ:Transferencia');
    expect(directNode).not.toContain('Moneda="USD"');
  });
});
