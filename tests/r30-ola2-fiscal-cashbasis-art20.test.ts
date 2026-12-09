import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { DeliverableDia17Doc } from '../src/views/reportes/deliverables/DeliverableDia17Doc';
import { buildDia17SheetData } from '../src/lib/excel-dia17-sheet';
import { calculateArt106PfIsr, calculateArt152AnnualPfIsr } from '../src/shared/engine/art106-tax.engine';
import { computeCashBasisFiscalSummary } from '../src/shared/engine/cash-basis-fiscal.engine';
import { appendCfdiRetencionesDesgloseFallback } from '../src/shared/engine/fiscal-trial-balance-retentions.helper';
import {
  checkSubsidioCausadoTope2026,
  getSubsidioEmpleoIngresoMaxMensual,
  getSubsidioEmpleoTopeMensual,
  parseNominaCfdiMetrics
} from '../src/shared/engine/payroll-summary-helpers';
import { buildBankPaymentNode } from '../src/shared/sat-anexo24-payments';
import type { CfdiDocument, Company, FiscalWorkpaperResponse, Poliza, PolizaMovement, RetencionDesgloseItem } from '../src/shared/types';

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp-r30',
    name: 'Servicios Integrales R30 SA de CV',
    rfc: 'SIR200101AB1',
    regimenFiscal: '626 - RESICO',
    codigoPostal: '06600',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2025,
    currentPeriod: 1,
    createdAt: '2025-01-01T00:00:00Z',
    ...overrides
  };
}

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi-1',
    companyId: 'comp-r30',
    uuid: '11111111-1111-4111-8111-111111111111',
    serie: 'A',
    folio: '1',
    claveProdServ: '81112100',
    tipoComprobante: 'I',
    direction: 'EMITIDO',
    emisorRfc: 'SIR200101AB1',
    emisorNombre: 'Servicios Integrales R30',
    receptorRfc: 'CLI200101XY9',
    receptorNombre: 'Cliente Uno',
    fecha: '2025-01-20T12:00:00',
    subtotal: 10_000,
    descuento: 0,
    ivaTrasladado: 1_600,
    ivaRetenido: 0,
    isrRetenido: 0,
    total: 11_600,
    moneda: 'MXN',
    tipoCambio: 1,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    conceptoPrincipal: 'Servicios profesionales',
    statusSat: 'VIGENTE',
    xmlRaw: '',
    polizaId: null,
    createdAt: '2025-01-20T12:00:00Z',
    ...overrides
  };
}

describe('Ronda 30 Ola 2 — Flujo de Efectivo, Art. 106/152, Art. 20 CFF, Subsidio y Anexo 24 ME', () => {
  it('AUD-AL-02: evita doble conteo cross-period cuando CFDI tiene polizaId en M+1 y acepta CFDI dic ejercicio-1 contabilizado en ene', () => {
    const company = makeCompany({ rfc: 'LOPH850101XX1', regimenFiscal: '626 - RESICO PF' });
    const cfdiEneContabFeb = makeCfdi({
      id: 'c-ene-feb',
      uuid: 'AAAA1111-1111-4111-8111-111111111111',
      fecha: '2025-01-25T10:00:00',
      subtotal: 10_000,
      ivaTrasladado: 1_600,
      total: 11_600,
      polizaId: 'pol-feb'
    });
    const cfdiDicAntContabEne = makeCfdi({
      id: 'c-dic-ene',
      uuid: 'BBBB1111-1111-4111-8111-111111111111',
      fecha: '2024-12-29T18:00:00',
      subtotal: 5_000,
      ivaTrasladado: 800,
      total: 5_800,
      polizaId: 'pol-ene'
    });
    const cfdiRecibidoEneContabFeb = makeCfdi({
      id: 'c-rec-ene-feb',
      uuid: 'CCCC1111-1111-4111-8111-111111111111',
      direction: 'RECIBIDO',
      emisorRfc: 'PROV800101AA1',
      fecha: '2025-01-28T12:00:00',
      subtotal: 4_000,
      ivaTrasladado: 640,
      ivaRetenido: 426.67,
      isrRetenido: 400,
      total: 3_813.33,
      polizaId: 'pol-feb'
    });

    const ene = computeCashBasisFiscalSummary({
      company,
      ejercicio: 2025,
      periodo: 1,
      cfdis: [cfdiEneContabFeb, cfdiDicAntContabEne, cfdiRecibidoEneContabFeb],
      polizaIdsInPeriod: new Set(['pol-ene'])
    });
    expect(ene.ingresosPeriodo).toBe(5_000);
    expect(ene.ivaTrasladadoCobradoPeriodo).toBe(800);
    expect(ene.ivaRetenidoPorPagarPeriodo).toBe(0);
    expect(ene.isrRetenidoPorPagarPeriodo).toBe(0);

    const feb = computeCashBasisFiscalSummary({
      company,
      ejercicio: 2025,
      periodo: 2,
      cfdis: [cfdiEneContabFeb, cfdiDicAntContabEne, cfdiRecibidoEneContabFeb],
      polizaIdsInPeriod: new Set(['pol-feb'])
    });
    expect(feb.ingresosPeriodo).toBe(10_000);
    expect(feb.ivaTrasladadoCobradoPeriodo).toBe(1_600);
    expect(feb.ivaRetenidoPorPagarPeriodo).toBe(426.67);
    expect(feb.isrRetenidoPorPagarPeriodo).toBe(400);

    // Compatibilidad cuando polizaId es null
    const sinPoliza = computeCashBasisFiscalSummary({
      company,
      ejercicio: 2025,
      periodo: 1,
      cfdis: [makeCfdi({ fecha: '2025-01-15T10:00:00', subtotal: 3_000, ivaTrasladado: 480, total: 3_480, polizaId: null })],
      polizaIdsInPeriod: new Set(['pol-ene'])
    });
    expect(sinPoliza.ingresosPeriodo).toBe(3_000);

    // Fallback de retenciones: sin doble conteo M / M+1 y acepta dic anterior contabilizado en ene
    const retEne: RetencionDesgloseItem[] = [];
    const cfdiRecDicAnt = makeCfdi({
      id: 'c-rec-dic-ene',
      direction: 'RECIBIDO',
      emisorRfc: 'PROV800101AA1',
      fecha: '2024-12-30T12:00:00',
      subtotal: 2_000,
      ivaTrasladado: 320,
      isrRetenido: 200,
      ivaRetenido: 213.33,
      total: 1_906.67,
      polizaId: 'pol-ene'
    });
    appendCfdiRetencionesDesgloseFallback({
      retencionesDesglose: retEne,
      needIsrFallback: true,
      needIvaFallback: true,
      isrRetenidoPorPagar: 200,
      ivaRetenidoPorPagar: 213.33,
      cfdis: [cfdiRecibidoEneContabFeb, cfdiRecDicAnt],
      polizaIdsInPeriod: new Set(['pol-ene']),
      ejercicio: 2025,
      periodo: 1
    });
    expect(retEne.reduce((s, r) => s + r.amount, 0)).toBeCloseTo(413.33, 2);
  });

  it('AUD-ME-07: calculateArt106PfIsr y calculateArt152AnnualPfIsr suman cuotaFija + impuestoMarginal redondeado sin desfase de $0.01', () => {
    const res106 = calculateArt106PfIsr(1_500_033, 3, 2025);
    expect(res106.bracketDetail).toBeDefined();
    const expected106 = Math.round((res106.bracketDetail!.cuotaFija + res106.bracketDetail!.impuestoMarginal) * 100);
    expect(res106.isrCents).toBe(expected106);

    const res152 = calculateArt152AnnualPfIsr(15_000_033, 2025);
    expect(res152.bracketDetail).toBeDefined();
    const expected152 = Math.round((res152.bracketDetail!.cuotaFija + res152.bracketDetail!.impuestoMarginal) * 100);
    expect(res152.isrCents).toBe(expected152);
  });

  it('AUD-ME-03: paridad Art. 20 CFF en Excel y PDF Día 17', () => {
    const company = makeCompany({ rfc: 'SIR200101AB1', regimenFiscal: '601 - General' });
    const wp: FiscalWorkpaperResponse = {
      company,
      ejercicio: 2025,
      periodo: 5,
      parameters: {
        companyId: company.id,
        ejercicio: 2025,
        periodo: 5,
        coeficienteUtilidad: 0.1,
        perdidasFiscalesPendientes: 0,
        pagosProvisionalesAnteriores: 10_000,
        saldoFavorIvaAnterior: 0,
        tipoCambioDofCierre: 20
      },
      isrProvisional: {
        regimenClave: '601',
        ingresosPeriodo: 100_000,
        ingresosAcumuladosEjercicio: 500_000,
        coeficienteUtilidadAplicado: 0.1,
        utilidadFiscalEstimada: 50_000,
        perdidasFiscalesAplicadas: 0,
        baseGravableIsr: 50_000,
        tasaIsrPct: 30,
        isrCausado: 15_000,
        pagosProvisionalesPrevios: 10_000,
        isrRetenidoPeriodo: 0,
        isrNetoAPagar: 1_234.51,
        deduccionesAutorizadasPeriodo: 0,
        esResico: false
      },
      ivaDefinitivo: {
        actosGravadosCobrado16: 100_000,
        ivaTrasladadoCobrado: 16_000,
        ivaAcreditablePagado: 13_000,
        ivaRetenidoPorPagar: 200.50,
        saldoFavorIvaAcreditable: 0,
        ivaNetoAPagar: 2_345.49,
        saldoFavorIvaRemanente: 0
      },
      retencionesDesglose: [
        { code: '216-01', name: 'ISR Retenido Sueldos', satGroupCode: '216.01', tipo: 'ISR', amount: 100.51 },
        { code: '216-10', name: 'IVA Retenido 10.67%', satGroupCode: '216.10', tipo: 'IVA', amount: 200.50 }
      ],
      resumenLineaCapturaSat: {
        isrProvisionalAPagar: 1_234.51,
        ivaDefinitivoAPagar: 2_345.49,
        retencionesIsrPorEnterar: 100.51,
        retencionesIvaPorEnterar: 200.50,
        totalEstimadoDia17: 3_881.01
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
      }
    };

    const sheet = buildDia17SheetData(wp, company, 2025, 5, 'Mayo');
    const findNum = (label: string) => {
      const row = sheet.find((r) => Array.isArray(r) && (r[0] as { value?: unknown })?.value === label);
      return (row?.[2] as { value?: number })?.value;
    };
    expect(findNum('(=) ISR Neto a Pagar Periodo')).toBe(1_235);
    expect(findNum('(=) IVA Neto a Pagar')).toBe(2_345);
    expect(findNum('Retenciones de ISR por Enterar')).toBe(101);
    expect(findNum('Retenciones de IVA por Enterar')).toBe(200);
    expect(findNum('TOTAL ESTIMADO LÍNEA CAPTURA')).toBe(1_235 + 2_345 + 101 + 200);

    const html = renderToStaticMarkup(
      DeliverableDia17Doc({
        company,
        year: 2025,
        period: 5,
        mesNombre: 'Mayo',
        firmName: 'Despacho R30',
        issuanceDate: '2025-06-10',
        fechaVencimientoDia17: '17 de junio de 2025',
        fiscalData: wp,
        isrSaldoNoAplicado: 0,
        auditorName: 'CPC Test',
        auditorCedula: '12345',
        legalRepName: 'Rep Test',
        legalRepTitle: 'Admin'
      })
    );
    expect(html).toContain('$3,881.00');
  });

  it('AUD-ME-06: Subsidio al Empleo Ene 2025 (UMA 2024), Feb-Dic 2025, 2026 y límite mensual de ingresos gravados', () => {
    expect(getSubsidioEmpleoTopeMensual(2025, 1)).toBe(390.12);
    expect(getSubsidioEmpleoTopeMensual(2025, 2)).toBe(474.65);
    expect(getSubsidioEmpleoTopeMensual(2026, 1)).toBe(536.21);
    expect(getSubsidioEmpleoTopeMensual(2026, 2)).toBe(535.65);

    expect(getSubsidioEmpleoIngresoMaxMensual(2025, 1)).toBe(9081);
    expect(getSubsidioEmpleoIngresoMaxMensual(2025, 2)).toBe(10171);
    expect(getSubsidioEmpleoIngresoMaxMensual(2026, 2)).toBe(11492.66);

    const ok2025Ene = checkSubsidioCausadoTope2026(390.12, 2025, 1, 9081);
    expect(ok2025Ene.exceedsCap).toBe(false);
    expect(ok2025Ene.exceedsIncomeLimit).toBe(false);

    const overIncome2025Ene = checkSubsidioCausadoTope2026(300, 2025, 1, 9081.01);
    expect(overIncome2025Ene.exceedsIncomeLimit).toBe(true);
    expect(overIncome2025Ene.exceedsCap).toBe(true);
    expect(overIncome2025Ene.alert).toContain('9081.00');

    const overIncome2026 = checkSubsidioCausadoTope2026(400, 2026, 3, 12000);
    expect(overIncome2026.exceedsIncomeLimit).toBe(true);
    expect(overIncome2026.alert).toContain('11492.66');

    const nominaExcedeIngreso = makeCfdi({
      tipoComprobante: 'N',
      fecha: '2025-02-15T12:00:00',
      fechaPago: '2025-02-15',
      subtotal: 11_000,
      total: 11_000,
      xmlRaw:
        '<nomina12:Nomina TipoNomina="O" NumDiasPagados="30"><nomina12:Percepciones TotalGravado="11000.00" TotalExento="0.00"/><nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="002" Importe="100.00"><nomina12:SubsidioAlEmpleo SubsidioCausado="100.00"/></nomina12:OtroPago></nomina12:OtrosPagos></nomina12:Nomina>'
    });
    const metrics = parseNominaCfdiMetrics(nominaExcedeIngreso);
    expect(metrics.subsidioAlert).toContain('10171.00');
  });

  it('AUD-BA-02: Anexo 24 buildBankPaymentNode emite Monto en ME con Moneda y TipCamb cuando hay cargoMe/abonoMe + tipoCambio', () => {
    const poliza: Poliza = {
      id: 'pol-usd',
      companyId: 'comp-r30',
      folio: 1,
      tipo: 'EGRESO',
      fecha: '2025-05-10',
      ejercicio: 2025,
      periodo: 5,
      origin: 'MANUAL',
      isBalanced: true,
      concepto: 'Pago proveedor extranjero',
      totalCargos: 20_000,
      totalAbonos: 20_000,
      cfdiUuid: null,
      createdAt: '2025-05-10T00:00:00Z',
      movements: []
    };
    const movMe: PolizaMovement = {
      id: 'm1',
      polizaId: 'pol-usd',
      accountId: 'acc-102',
      accountCode: '102-02-001',
      accountName: 'BBVA USD',
      referencia: 'TRF-100',
      concepto: 'Pago USD',
      cargo: 0,
      abono: 20_000,
      abonoMe: 1_000,
      tipoCambio: 20,
      cfdiMoneda: 'USD',
      cfdiUuid: null,
      accountOri: '012180001234567890',
      bankCodeOri: '012',
      accountDest: '014180009876543210',
      bankCodeDest: '014'
    };

    const xmlMe = buildBankPaymentNode('2025-05-10', poliza, movMe, 'XEXX010101000', ' Moneda="USD" TipCamb="20.0000"');
    expect(xmlMe).toContain('Monto="1000.00"');
    expect(xmlMe).toContain('Moneda="USD"');
    expect(xmlMe).toContain('TipCamb="20.0000"');

    const movMxnOnly: PolizaMovement = { ...movMe, abonoMe: null, tipoCambio: null };
    const xmlMxn = buildBankPaymentNode('2025-05-10', poliza, movMxnOnly, 'XEXX010101000', ' Moneda="USD" TipCamb="20.0000"');
    expect(xmlMxn).toContain('Monto="20000.00"');
    expect(xmlMxn).not.toContain('Moneda="USD"');
  });
});
