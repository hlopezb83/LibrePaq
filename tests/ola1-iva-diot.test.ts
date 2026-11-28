import { describe, expect, test } from 'bun:test';
import {
  classifyReceivedCfdiArt5,
  computeCashBasisFiscalSummary
} from '../src/shared/engine/cash-basis-fiscal.engine';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import { buildDiot54BatchLine, resolveDiotDocAmounts } from '../src/shared/engine/diot-txt';
import { computeFiscalWorkpaperFromTrialBalance } from '../src/shared/engine/fiscal-trial-balance.engine';
import type { AccountWithBalance, CfdiDocument, Company, Poliza, TaxParametersRecord } from '../src/shared/types';

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp-1',
    name: 'Empresa Prueba SA de CV',
    rfc: 'EMP260101AA1',
    regimenFiscal: '626',
    codigoPostal: '06600',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2026,
    currentPeriod: 2,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeCfdi(overrides: Partial<CfdiDocument> & Record<string, unknown> = {}): CfdiDocument {
  return {
    id: crypto.randomUUID(),
    companyId: 'comp-1',
    uuid: crypto.randomUUID().toUpperCase(),
    fecha: '2026-02-10',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'PRO010101AA1',
    emisorNombre: 'Proveedor Uno SA',
    receptorRfc: 'EMP260101AA1',
    receptorNombre: 'Empresa Prueba SA de CV',
    conceptoPrincipal: 'Servicios generales',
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
    polizaId: null,
    xmlRaw: '',
    ...overrides
  } as CfdiDocument;
}

function makeParams(companyId = 'comp-1'): TaxParametersRecord {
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
    companyId: 'comp-1',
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

describe('Ola 1 — P0-2 (Art. 5 LIVA proration) & P0-3 (Día 17 <-> DIOT alignment)', () => {
  test('P0-3: Día 17 passes polizaIdsInPeriod to computeCashBasisFiscalSummary so cross-month posted CFDIs align with DIOT', () => {
    const company = makeCompany({ regimenFiscal: '626', rfc: 'PER260101AA1' });
    const periodPolizas: Poliza[] = [
      {
        id: 'pol-feb-1',
        companyId: company.id,
        tipo: 'EGRESO',
        folio: 1,
        fecha: '2026-02-02',
        concepto: 'Pago gasto enero contabilizado en febrero',
        cfdiUuid: 'GAS-ENE-POSTED-FEB',
        origin: 'ADD_AUTO',
        ejercicio: 2026,
        periodo: 2,
        totalCargos: 11_600,
        totalAbonos: 11_600,
        isBalanced: true,
        createdAt: '2026-02-02T00:00:00Z',
        movements: []
      },
      {
        id: 'pol-feb-2',
        companyId: company.id,
        tipo: 'INGRESO',
        folio: 2,
        fecha: '2026-02-10',
        concepto: 'Venta febrero',
        cfdiUuid: 'ING-FEB-1',
        origin: 'ADD_AUTO',
        ejercicio: 2026,
        periodo: 2,
        totalCargos: 58_000,
        totalAbonos: 58_000,
        isBalanced: true,
        createdAt: '2026-02-10T00:00:00Z',
        movements: []
      }
    ];

    const cfdis: CfdiDocument[] = [
      makeCfdi({
        uuid: 'ING-FEB-1',
        direction: 'EMITIDO',
        fecha: '2026-02-10',
        subtotal: 50_000,
        ivaTrasladado: 8_000,
        total: 58_000,
        polizaId: 'pol-feb-2',
        taxBreakdown: { base16: 50_000, iva16: 8_000, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
      }),
      makeCfdi({
        uuid: 'GAS-ENE-POSTED-FEB',
        direction: 'RECIBIDO',
        fecha: '2026-01-28',
        subtotal: 10_000,
        ivaTrasladado: 1_600,
        total: 11_600,
        polizaId: 'pol-feb-1',
        taxBreakdown: { base16: 10_000, iva16: 1_600, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
      })
    ];

    const trialBalance: AccountWithBalance[] = [
      makeAccount('401-01-001', 'Ventas 16%', 'INGRESOS', 'ACREEDORA', '401.01', 0, 50_000),
      makeAccount('208-01-001', 'IVA Cobrado', 'PASIVO', 'ACREEDORA', '208.01', 0, 8_000),
      makeAccount('118-01-001', 'IVA Acreditable', 'ACTIVO', 'DEUDORA', '118.01', 1_600, 0)
    ];

    const wp = computeFiscalWorkpaperFromTrialBalance({
      company,
      ejercicio: 2026,
      periodo: 2,
      parameters: makeParams(company.id),
      trialBalance,
      cfdis,
      periodPolizas
    });

    const diot = computeDiotReportData({
      company,
      ejercicio: 2026,
      periodo: 2,
      cfdis,
      polizaIdsInPeriod: new Set(periodPolizas.map((p) => p.id)),
      trialBalance,
      periodPolizas
    });

    expect(wp.isrProvisional.deduccionesAutorizadasPeriodo).toBe(10_000);
    expect(wp.ivaDefinitivo.ivaAcreditablePagado).toBe(1_600);
    expect(diot.totals.ivaAcreditable16).toBe(1_600);
    expect(wp.ivaDefinitivo.ivaAcreditablePagado).toBe(diot.totals.ivaAcreditable16);
  });

  test('P0-3: PM 601 reconstructs actosGravadosCobrado16 from real rate breakdown when available and falls back to iva/0.16 otherwise', () => {
    const pm = makeCompany({ regimenFiscal: '601', rfc: 'PMO260101AA1' });
    const tb: AccountWithBalance[] = [
      makeAccount('401-01-001', 'Ventas', 'INGRESOS', 'ACREEDORA', '401.01', 0, 175_000),
      makeAccount('208-01-001', 'IVA Cobrado', 'PASIVO', 'ACREEDORA', '208.01', 0, 20_000)
    ];

    const wpWithBreakdown = computeFiscalWorkpaperFromTrialBalance({
      company: pm,
      ejercicio: 2026,
      periodo: 3,
      parameters: makeParams(pm.id),
      trialBalance: tb,
      cfdis: [
        makeCfdi({
          uuid: 'PM-EM-16',
          direction: 'EMITIDO',
          fecha: '2026-03-05',
          subtotal: 100_000,
          ivaTrasladado: 16_000,
          total: 116_000,
          taxBreakdown: { base16: 100_000, iva16: 16_000, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
        }),
        makeCfdi({
          uuid: 'PM-EM-8-0',
          direction: 'EMITIDO',
          fecha: '2026-03-06',
          subtotal: 75_000,
          ivaTrasladado: 4_000,
          total: 79_000,
          taxBreakdown: { base16: 0, iva16: 0, base8: 50_000, iva8: 4_000, base0: 25_000, baseExento: 0, ieps: 0 }
        })
      ]
    });
    expect(wpWithBreakdown.ivaDefinitivo.actosGravadosCobrado16).toBe(100_000);

    const wpFallback = computeFiscalWorkpaperFromTrialBalance({
      company: pm,
      ejercicio: 2026,
      periodo: 3,
      parameters: makeParams(pm.id),
      trialBalance: [
        makeAccount('401-01-001', 'Ventas', 'INGRESOS', 'ACREEDORA', '401.01', 0, 100_000),
        makeAccount('208-01-001', 'IVA Cobrado', 'PASIVO', 'ACREEDORA', '208.01', 0, 16_000)
      ],
      cfdis: []
    });
    expect(wpFallback.ivaDefinitivo.actosGravadosCobrado16).toBe(100_000);
  });

  test('P0-2: cash-basis-fiscal classifies GRAVADO (100%), EXENTO (0%), and MIXTO (default when exentosCents > 0, prorated)', () => {
    const cfdis: CfdiDocument[] = [
      makeCfdi({
        uuid: 'EM-GRAV',
        direction: 'EMITIDO',
        fecha: '2026-04-01',
        subtotal: 200_000,
        ivaTrasladado: 32_000,
        total: 232_000,
        taxBreakdown: { base16: 200_000, iva16: 32_000, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
      }),
      makeCfdi({
        uuid: 'EM-EX',
        direction: 'EMITIDO',
        fecha: '2026-04-02',
        subtotal: 100_000,
        ivaTrasladado: 0,
        total: 100_000,
        taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 0, baseExento: 100_000, ieps: 0 }
      }),
      makeCfdi({
        uuid: 'REC-GRAVADO',
        direction: 'RECIBIDO',
        fecha: '2026-04-05',
        subtotal: 10_000,
        ivaTrasladado: 1_600,
        total: 11_600,
        art5IvaClassification: 'GRAVADO',
        taxBreakdown: { base16: 10_000, iva16: 1_600, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
      }),
      makeCfdi({
        uuid: 'REC-EXENTO',
        direction: 'RECIBIDO',
        fecha: '2026-04-06',
        subtotal: 10_000,
        ivaTrasladado: 1_600,
        total: 11_600,
        art5IvaClassification: 'EXENTO',
        taxBreakdown: { base16: 10_000, iva16: 1_600, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
      }),
      makeCfdi({
        uuid: 'REC-DEFAULT-MIXTO',
        direction: 'RECIBIDO',
        fecha: '2026-04-07',
        subtotal: 10_000,
        ivaTrasladado: 1_600,
        total: 11_600,
        taxBreakdown: { base16: 10_000, iva16: 1_600, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
      })
    ];

    const res = computeCashBasisFiscalSummary({
      company: makeCompany(),
      ejercicio: 2026,
      periodo: 4,
      cfdis
    });

    expect(res.ivaBreakdown.prorationFactor).toBe(0.6666);
    expect(res.art5IvaBreakdown.ivaAcreditableIntacto).toBe(1_600);
    expect(res.art5IvaBreakdown.ivaAcreditableMixtoSinProrrateo).toBe(1_600);
    expect(res.art5IvaBreakdown.ivaAcreditableMixtoProrrateado).toBe(1_066.56);
    expect(res.art5IvaBreakdown.ivaExentoNoAcreditable).toBe(1_600);
    expect(res.ivaBreakdown.ivaAcreditableSinProrrateo).toBe(3_200);
    expect(res.ivaBreakdown.ivaAcreditableProrrateado).toBe(2_666.56);
    expect(res.ivaAcreditablePagadoPeriodo).toBe(2_666.56);

    // Without exempt acts, untagged defaults to GRAVADO
    expect(classifyReceivedCfdiArt5(makeCfdi(), false)).toBe('GRAVADO');
    expect(classifyReceivedCfdiArt5(makeCfdi(), true)).toBe('MIXTO');
  });

  test('P0-2: diot-txt outputs GRAVADO in intact cols (18/20/22/24/26) and MIXTO in proportional cols (19/21/23/25/27)', () => {
    const docGrav16 = makeCfdi({
      art5IvaClassification: 'GRAVADO',
      subtotal: 10_000,
      ivaTrasladado: 1_600,
      total: 11_600,
      taxBreakdown: { base16: 10_000, iva16: 1_600, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
    });
    const docMixto16 = makeCfdi({
      subtotal: 10_000,
      ivaTrasladado: 1_600,
      total: 11_600,
      taxBreakdown: { base16: 10_000, iva16: 1_600, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
    });
    const docExento = makeCfdi({
      art5IvaClassification: 'EXENTO',
      subtotal: 10_000,
      ivaTrasladado: 1_600,
      total: 11_600,
      taxBreakdown: { base16: 10_000, iva16: 1_600, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
    });

    const amtGrav = resolveDiotDocAmounts(docGrav16, undefined, { prorationFactor: 0.5 });
    expect(amtGrav.art5Classification).toBe('GRAVADO');
    expect(amtGrav.iva16Mxn).toBe(1_600);
    expect(amtGrav.iva16Proporcional).toBe(0);

    const amtMix = resolveDiotDocAmounts(docMixto16, undefined, { prorationFactor: 0.5 });
    expect(amtMix.art5Classification).toBe('MIXTO');
    expect(amtMix.iva16Mxn).toBe(800);
    expect(amtMix.iva16Proporcional).toBe(800);

    const amtEx = resolveDiotDocAmounts(docExento, undefined, { prorationFactor: 0.5 });
    expect(amtEx.art5Classification).toBe('EXENTO');
    expect(amtEx.iva16Mxn).toBe(0);
    expect(amtEx.ivaNoAcreditable16Exento).toBe(1_600);
    expect(amtEx.ivaNoAcreditable16).toBe(0);

    // 1-based SAT fields 18/19 (8% N), 20/21 (8% S), 22/23 (16%), 24/25 (Imp Tang), 26/27 (Imp Intang)
    // correspond to 0-based indices 17/18, 19/20, 21/22, 23/24, 25/26.
    const colsNorte = buildDiot54BatchLine({
      rfc: 'PRO010101AA1',
      nombre: 'Proveedor',
      tipoTercero: '04',
      tipoOperacion: '85',
      regionFronteriza: 'NORTE',
      actosPagados8: 1_000,
      ivaAcreditable8: 80, // 40 intacto (col 18) + 40 prop (col 19)
      ivaAcreditable8Proporcional: 40,
      actosPagados16: 20_000,
      ivaAcreditable16: amtGrav.iva16Mxn + amtMix.iva16Mxn, // 1600 intacto (col 22) + 800 prop (col 23)
      ivaAcreditable16Proporcional: amtGrav.iva16Proporcional + amtMix.iva16Proporcional,
      ivaAcreditableImportacionesTangibles: 300,
      ivaAcreditableImportacionesTangiblesProporcional: 100, // 200 intacto (col 24) + 100 prop (col 25)
      ivaAcreditableImportacionesIntangibles: 500,
      ivaAcreditableImportacionesIntangiblesProporcional: 200, // 300 intacto (col 26) + 200 prop (col 27)
      ivaRetenido: 0
    }).split('|');

    expect(colsNorte[17]).toBe('40');  // Campo 18: 8% Norte íntegro
    expect(colsNorte[18]).toBe('40');  // Campo 19: 8% Norte proporcional
    expect(colsNorte[21]).toBe('1600'); // Campo 22: 16% íntegro
    expect(colsNorte[22]).toBe('800');  // Campo 23: 16% proporcional
    expect(colsNorte[23]).toBe('200');  // Campo 24: Imp. Tangibles íntegro
    expect(colsNorte[24]).toBe('100');  // Campo 25: Imp. Tangibles proporcional
    expect(colsNorte[25]).toBe('300');  // Campo 26: Imp. Intangibles íntegro
    expect(colsNorte[26]).toBe('200');  // Campo 27: Imp. Intangibles proporcional

    const colsSur = buildDiot54BatchLine({
      rfc: 'PRO010101AA1',
      nombre: 'Proveedor Sur',
      tipoTercero: '04',
      tipoOperacion: '85',
      regionFronteriza: 'SUR',
      actosPagados8: 1_000,
      ivaAcreditable8: 80,
      ivaAcreditable8Proporcional: 30,
      actosPagados16: 0,
      ivaAcreditable16: 0,
      ivaRetenido: 0
    }).split('|');
    expect(colsSur[19]).toBe('50'); // Campo 20: 8% Sur íntegro
    expect(colsSur[20]).toBe('30'); // Campo 21: 8% Sur proporcional
  });
});
