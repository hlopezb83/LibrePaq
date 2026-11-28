import { describe, expect, test } from 'bun:test';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import { buildDiot54BatchLine, resolveDiotDocAmounts, validateDiotBatchLines } from '../src/shared/engine/diot-txt';
import { computeFiscalWorkpaperFromTrialBalance } from '../src/shared/engine/fiscal-trial-balance.engine';
import { buildSatDypCasillas, formatSatDypWorkpaperText } from '../src/shared/engine/sat-dyp-formatter';
import type { AccountWithBalance, CfdiDocument, Company, Poliza, TaxParametersRecord } from '../src/shared/types';

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp-ola2',
    name: 'Empresa Ola 2 SA de CV',
    rfc: 'EO2260101AA1',
    regimenFiscal: '626',
    codigoPostal: '06600',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2026,
    currentPeriod: 5,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeParams(companyId = 'comp-ola2'): TaxParametersRecord {
  return {
    companyId,
    ejercicio: 2026,
    coeficienteUtilidad: 0.2,
    perdidasFiscalesPendientes: 0,
    ptuPagadaEjercicio: 0,
    saldoFavorIvaAnterior: 0,
    pagosProvisionalesAnteriores: 0,
    tipoCambioDofCierre: 19.85
  };
}

function makeAccount(
  code: string,
  name: string,
  type: AccountWithBalance['type'],
  nature: AccountWithBalance['nature'],
  satGroupCode: string,
  periodCharges = 0,
  periodCredits = 0
): AccountWithBalance {
  const finalBalance = nature === 'DEUDORA' ? periodCharges - periodCredits : periodCredits - periodCharges;
  return {
    id: `acc-${code}`,
    companyId: 'comp-ola2',
    code,
    name,
    type,
    nature,
    parentCode: null,
    level: 3,
    isAffectable: true,
    satGroupCode,
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges,
    periodCredits,
    finalBalance
  };
}

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: crypto.randomUUID(),
    companyId: 'comp-ola2',
    uuid: crypto.randomUUID().toUpperCase(),
    fecha: '2026-05-10',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'PRO010101AA1',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'EO2260101AA1',
    receptorNombre: 'Empresa Ola 2 SA de CV',
    conceptoPrincipal: 'Servicios profesionales',
    claveProdServ: '80101500',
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
    statusSat: 'VIGENTE',
    polizaId: 'pol-1',
    xmlRaw: '',
    ...overrides
  };
}

describe('Ola 2 — P1-1, P1-2, P1-3 (SAT DyP & DIOT)', () => {
  test('P1-1: CFDI fallback splits ISR retentions (216.01/216.03/216.04/216.09) and IVA retentions (4% vs 10.6667%)', () => {
    const company = makeCompany({ regimenFiscal: '626', rfc: 'PER260101AA1' });
    const cfdis: CfdiDocument[] = [
      makeCfdi({
        uuid: 'NOM-1',
        tipoComprobante: 'N',
        direction: 'EMITIDO',
        subtotal: 20_000,
        ivaTrasladado: 0,
        isrRetenido: 1_500,
        total: 18_500
      }),
      makeCfdi({
        uuid: 'ARR-1',
        conceptoPrincipal: 'Renta de oficina mayo',
        subtotal: 10_000,
        ivaTrasladado: 1_600,
        isrRetenido: 1_000,
        ivaRetenido: 1_066.67,
        total: 10_533.33
      }),
      makeCfdi({
        uuid: 'HON-1',
        conceptoPrincipal: 'Honorarios contables',
        subtotal: 10_000,
        ivaTrasladado: 1_600,
        isrRetenido: 1_000,
        ivaRetenido: 1_066.67,
        total: 10_533.33
      }),
      makeCfdi({
        uuid: 'RES-1',
        conceptoPrincipal: 'Servicio flete RESICO',
        subtotal: 10_000,
        ivaTrasladado: 1_600,
        isrRetenido: 125,
        ivaRetenido: 400,
        total: 11_075
      })
    ];

    const wp = computeFiscalWorkpaperFromTrialBalance({
      company,
      ejercicio: 2026,
      periodo: 5,
      parameters: makeParams(company.id),
      trialBalance: [makeAccount('401-01-001', 'Ventas', 'INGRESOS', 'ACREEDORA', '401.01', 0, 50_000)],
      cfdis
    });

    const desglose = wp.retencionesDesglose ?? [];
    expect(desglose.find((r) => r.satGroupCode === '216.01')?.amount).toBe(1_500);
    expect(desglose.find((r) => r.satGroupCode === '216.03')?.amount).toBe(1_000);
    expect(desglose.find((r) => r.satGroupCode === '216.04')?.amount).toBe(1_000);
    expect(desglose.find((r) => r.satGroupCode === '216.09')?.amount).toBe(125);
    const iva4 = desglose.find((r) => r.tipo === 'IVA' && r.name.includes('4%'));
    const iva1067 = desglose.find((r) => r.tipo === 'IVA' && r.name.includes('10.6667%'));
    expect(iva4?.amount).toBe(400);
    expect(iva1067?.amount).toBe(2_133.34);
  });

  test('P1-2: Día 17 & sat-dyp-formatter expose separate field/line for ISR retenido por bancos (Art. 54 LISR)', () => {
    const pm = makeCompany({ regimenFiscal: '601', rfc: 'PMO260101AA1' });
    const tb: AccountWithBalance[] = [
      makeAccount('401-01-001', 'Ventas', 'INGRESOS', 'ACREEDORA', '401.01', 0, 200_000),
      makeAccount('113-02-001', 'ISR Retenido Clientes', 'ACTIVO', 'DEUDORA', '113.02', 500, 0),
      makeAccount('113-02-002', 'ISR Retenido por Bancos Sistema Financiero Art. 54', 'ACTIVO', 'DEUDORA', '113.02', 300, 0)
    ];

    const wp = computeFiscalWorkpaperFromTrialBalance({
      company: pm,
      ejercicio: 2026,
      periodo: 5,
      parameters: makeParams(pm.id),
      trialBalance: tb,
      cfdis: []
    });

    expect((wp.isrProvisional as { isrRetenidoBancos?: number }).isrRetenidoBancos).toBe(300);
    expect(wp.isrProvisional.isrRetenidoPeriodo).toBe(800);

    const casillas = buildSatDypCasillas(wp, 2026, 5);
    expect(casillas.find((c) => c.id === 'isr-ret-favor')?.valuePesos).toBe(500);
    expect(casillas.find((c) => c.id === 'isr-ret-bancos')?.valuePesos).toBe(300);

    const txt = formatSatDypWorkpaperText(wp, 2026, 5);
    expect(txt).toContain('ISR Retenido por Terceros: -$500');
    expect(txt).toContain('ISR Retenido por Bancos / Sistema Financiero (Art. 54 LISR): -$300');
  });

  test('P1-3: diot-txt flags missing pais for foreign (05), supports NC on 0%/exempt, and diot.engine exposes rate totals', () => {
    const lineNoPais = buildDiot54BatchLine({
      rfc: 'XEXX010101000',
      nombre: 'Foreign Vendor',
      idFiscal: 'TAX-123',
      tipoTercero: '05',
      tipoOperacion: '85',
      actosPagados16: 0,
      ivaAcreditable16: 0,
      ivaRetenido: 0
    });
    const warnings = validateDiotBatchLines([{ rfc: 'XEXX010101000', nombre: 'Foreign Vendor', batchLine: lineNoPais }]);
    expect(warnings.some((w) => w.message.includes('Campo 6 país de residencia vacío'))).toBe(true);

    // NC (Tipo E) on 0% and exempt
    const ncZero = resolveDiotDocAmounts(
      makeCfdi({
        tipoComprobante: 'E',
        subtotal: 2_000,
        ivaTrasladado: 0,
        total: 2_000,
        taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 2_000, baseExento: 0, ieps: 0 }
      })
    );
    expect(ncZero.baseCero).toBe(2_000);

    const polizas: Poliza[] = [
      {
        id: 'pol-1',
        companyId: 'comp-ola2',
        tipo: 'EGRESO',
        folio: 1,
        fecha: '2026-05-10',
        concepto: 'Compras',
        cfdiUuid: null,
        origin: 'ADD_AUTO',
        ejercicio: 2026,
        periodo: 5,
        totalCargos: 0,
        totalAbonos: 0,
        isBalanced: true,
        createdAt: '2026-05-10T00:00:00Z',
        movements: []
      }
    ];

    const diot = computeDiotReportData({
      company: makeCompany(),
      ejercicio: 2026,
      periodo: 5,
      cfdis: [
        makeCfdi({
          uuid: 'C16',
          emisorRfc: 'AAA010101AA1',
          subtotal: 10_000,
          ivaTrasladado: 1_600,
          total: 11_600,
          taxBreakdown: { base16: 10_000, iva16: 1_600, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
        }),
        makeCfdi({
          uuid: 'C8',
          emisorRfc: 'BBB010101AA1',
          subtotal: 5_000,
          ivaTrasladado: 400,
          total: 5_400,
          taxBreakdown: { base16: 0, iva16: 0, base8: 5_000, iva8: 400, base0: 0, baseExento: 0, ieps: 0 }
        }),
        makeCfdi({
          uuid: 'C0',
          emisorRfc: 'CCC010101AA1',
          subtotal: 3_000,
          ivaTrasladado: 0,
          total: 3_000,
          taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 3_000, baseExento: 0, ieps: 0 }
        }),
        makeCfdi({
          uuid: 'NC0',
          tipoComprobante: 'E',
          emisorRfc: 'CCC010101AA1',
          subtotal: 1_000,
          ivaTrasladado: 0,
          total: 1_000,
          taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 1_000, baseExento: 0, ieps: 0 }
        }),
        makeCfdi({
          uuid: 'CEX',
          emisorRfc: 'DDD010101AA1',
          subtotal: 4_000,
          ivaTrasladado: 0,
          total: 4_000,
          taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 0, baseExento: 4_000, ieps: 0 }
        })
      ],
      polizaIdsInPeriod: new Set(['pol-1']),
      trialBalance: [],
      periodPolizas: polizas
    });

    const totals = diot.totals as typeof diot.totals & {
      actosPagados16Only: number;
      actosPagados8: number;
      actosPagados0: number;
      actosExentos: number;
      ivaAcreditable8: number;
    };
    expect(totals.actosPagados16Only).toBe(10_000);
    expect(totals.actosPagados8).toBe(5_000);
    expect(totals.actosPagados0).toBe(2_000); // 3,000 - 1,000 NC
    expect(totals.actosExentos).toBe(4_000);
    expect(totals.ivaAcreditable8).toBe(400);
  });
});
