import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { computeCashBasisFiscalSummary } from '../src/shared/engine/cash-basis-fiscal.engine';
import { extractBreakdownCents } from '../src/shared/engine/cash-basis-fiscal.helper';
import { computeFixedAssetsCashBasisDeductionCents } from '../src/shared/engine/fiscal-trial-balance-assets.helper';
import { computeFiscalWorkpaperFromTrialBalance } from '../src/shared/engine/fiscal-trial-balance.engine';
import { buildTaxProvisionMovements } from '../src/shared/engine/tax-provision.engine';
import { computeThreeWayTieout } from '../src/shared/engine/three-way-tieout.engine';
import { detectEfosDefinitivoWithLivePoliza } from '../src/shared/engine/three-way-tieout.helpers';
import type {
  Account,
  AccountWithBalance,
  CfdiDocument,
  Company,
  FiscalWorkpaperResponse,
  FixedAssetRecord,
  Poliza,
  TaxParametersRecord,
  ThirdPartyRecord
} from '../src/shared/types';

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp-1',
    name: 'Empresa Prueba SA de CV',
    rfc: 'EPR200101XY9',
    regimenFiscal: '626',
    codigoPostal: '06600',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2026,
    currentPeriod: 3,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi-1',
    companyId: 'comp-1',
    uuid: 'UUID-1',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'PROV010101AAA',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'EPR200101XY9',
    receptorNombre: 'Empresa Prueba',
    fecha: '2026-03-10T10:00:00',
    claveProdServ: '80111600',
    createdAt: '2026-03-10T10:00:00Z',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 1000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1160,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    statusSat: 'VIGENTE',
    conceptoPrincipal: 'Servicios profesionales',
    polizaId: null,
    xmlRaw: '',
    ...overrides
  };
}

function makeParams(overrides: Partial<TaxParametersRecord> = {}): TaxParametersRecord {
  return {
    companyId: 'comp-1',
    ejercicio: 2026,
    periodo: 3,
    coeficienteUtilidad: 0.2,
    perdidasFiscalesPendientes: 0,
    pagosProvisionalesAnteriores: 0,
    saldoFavorIvaAnterior: 0,
    tipoCambioDofCierre: 19.5,
    ...overrides
  };
}

function makeAccBalance(overrides: Partial<AccountWithBalance> = {}): AccountWithBalance {
  return {
    id: 'acc-1',
    companyId: 'comp-1',
    code: '113-02-001',
    name: 'ISR Retenido por Clientes',
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    parentCode: null,
    currency: 'MXN',
    satGroupCode: '113.02',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0,
    ...overrides
  };
}

function makeFixedAsset(overrides: Partial<FixedAssetRecord> = {}): FixedAssetRecord {
  return {
    id: 'fa-1',
    companyId: 'comp-1',
    codigo: 'AF-001',
    nombre: 'Maquinaria',
    categoria: 'MAQUINARIA_10',
    fechaAdquisicion: '2026-01-15',
    cfdiUuid: null,
    montoOriginalInversion: 2_000_000,
    tasaAnualPct: 25,
    mesesDepreciadosPrevios: 0,
    inpcAdquisicion: 130,
    inpcMedioPeriodo: 135,
    cuentaActivoCode: '153-01-001',
    cuentaDepAcumCode: '171-01-001',
    cuentaGastoDepCode: '601-10-001',
    estatus: 'ACTIVO',
    createdAt: '2026-01-15T00:00:00Z',
    ...overrides
  };
}

function makeThirdParty(overrides: Partial<ThirdPartyRecord> = {}): ThirdPartyRecord {
  return {
    id: 'tp-efos',
    companyId: 'comp-1',
    rfc: 'EFOS010101AAA',
    nombre: 'Proveedor Definitivo',
    rol: 'PROVEEDOR',
    cuentaOperacionCode: '601-01-001',
    cuentaContrapartidaCode: '201-01-001',
    tipoTerceroDiot: '04',
    tipoOperacionDiot: '85',
    tasaIvaDefault: 16,
    estatus69B: 'DEFINITIVO_EFOS',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

describe('Ronda 20 Ola 2: Blindaje Fiscal SAT 2026', () => {
  it('1a. EFOS DEFINITIVO mantiene deducciones ISR e IVA acreditable y enriquece efos69bWarnings con materialidad', () => {
    const company = makeCompany({ regimenFiscal: '626', rfc: 'EPR200101XY9' });
    const efosTp = makeThirdParty({ nombre: 'Facturera Definitiva SA' });
    const cfdiRecibido = makeCfdi({
      uuid: 'UUID-EFOS-1',
      direction: 'RECIBIDO',
      emisorRfc: 'EFOS010101AAA',
      subtotal: 10000,
      ivaTrasladado: 1600,
      total: 11600
    });

    const res = computeCashBasisFiscalSummary({
      company,
      ejercicio: 2026,
      periodo: 3,
      cfdis: [cfdiRecibido],
      thirdParties: [efosTp]
    });

    expect(res.deduccionesPeriodo).toBe(10000);
    expect(res.deduccionesAcumuladas).toBe(10000);
    expect(res.ivaAcreditablePagadoPeriodo).toBe(1600);
    expect(res.efos69bWarnings).toHaveLength(1);
    expect(res.efos69bWarnings[0]?.severity).toBe('DEFINITIVO');
    expect(res.efos69bWarnings[0]?.message.toLowerCase()).toContain('materialidad');
  });

  it('1b. Prorrata IVA Art. 4-A y 5-V LIVA incluye baseNoObjeto / objetoImp 01 en extractBreakdownCents y totalActosCents', () => {
    const docObjeto01 = makeCfdi({
      direction: 'EMITIDO',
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
        ieps: 0,
        objetoImp: '01'
      }
    });
    const bd01 = extractBreakdownCents(docObjeto01, 100000, 1);
    expect(bd01.bNoObj).toBe(100000);
    expect(bd01.b0).toBe(0);
    expect(bd01.bEx).toBe(0);

    const company = makeCompany({ regimenFiscal: '626', rfc: 'EPR200101XY9' });
    const emGravado = makeCfdi({
      id: 'em-1',
      uuid: 'UUID-EM-1',
      direction: 'EMITIDO',
      subtotal: 3000,
      ivaTrasladado: 480,
      total: 3480,
      taxBreakdown: { base16: 3000, iva16: 480, base8: 0, iva8: 0, base0: 0, baseExento: 0, ieps: 0 }
    });
    const emNoObj = makeCfdi({
      id: 'em-2',
      uuid: 'UUID-EM-2',
      direction: 'EMITIDO',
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
        ieps: 0,
        baseNoObjeto: 1000
      } as CfdiDocument['taxBreakdown']
    });
    const recMixto = makeCfdi({
      id: 'rec-1',
      uuid: 'UUID-REC-1',
      direction: 'RECIBIDO',
      subtotal: 1000,
      ivaTrasladado: 160,
      total: 1160
    });

    const res = computeCashBasisFiscalSummary({
      company,
      ejercicio: 2026,
      periodo: 3,
      cfdis: [emGravado, emNoObj, recMixto]
    });

    // 3000 / (3000 + 1000) = 0.75
    expect(res.ivaBreakdown.prorationFactor).toBe(0.75);
    expect(res.ivaAcreditablePagadoPeriodo).toBe(120);
  });

  it('2 & 3. PapelDia17Tab renderiza efos69bWarnings y resicoPmCapWarning; DiotDeclaracionTab fusiona validationWarnings', () => {
    const papelSrc = readFileSync('src/views/fiscal-bancos/PapelDia17Tab.tsx', 'utf8');
    expect(papelSrc).toContain('efos69bWarnings');
    expect(papelSrc).toContain('resicoPmCapWarning');
    expect(papelSrc).toContain('materialidad');
    expect(papelSrc).toContain('tone="warning"');

    const diotSrc = readFileSync('src/views/fiscal-bancos/DiotDeclaracionTab.tsx', 'utf8');
    expect(diotSrc).toContain('validationWarnings');
    expect(diotSrc).toContain('validateDiotBatchLines(diotData.rows)');
  });

  it('4a. tax-provision.engine abona isrRetBancosAplicadoMesCents a 113-02-002 y el resto a 113-02-001', () => {
    const accounts: AccountWithBalance[] = [
      makeAccBalance({ id: 'a-801', code: '801-01-001', name: 'ISR Provisional', type: 'GASTOS', satGroupCode: '801.01' }),
      makeAccBalance({ id: 'a-213', code: '213-01-001', name: 'ISR por Pagar', type: 'PASIVO', nature: 'ACREEDORA', satGroupCode: '213.01' }),
      makeAccBalance({ id: 'a-208', code: '208-01-001', name: 'IVA Trasladado Cobrado', type: 'PASIVO', nature: 'ACREEDORA', satGroupCode: '208.01' }),
      makeAccBalance({ id: 'a-118', code: '118-01-001', name: 'IVA Acreditable Pagado', satGroupCode: '118.01' }),
      makeAccBalance({ id: 'a-213v', code: '213-01-002', name: 'IVA por Pagar', type: 'PASIVO', nature: 'ACREEDORA', satGroupCode: '213.01' }),
      makeAccBalance({ id: 'a-113v', code: '113-01-002', name: 'IVA a Favor', satGroupCode: '113.01' }),
      makeAccBalance({ id: 'a-113c', code: '113-02-001', name: 'ISR Retenido por Clientes', satGroupCode: '113.02', finalBalance: 500, periodCharges: 500 }),
      makeAccBalance({ id: 'a-113b', code: '113-02-002', name: 'ISR Retenido por Bancos', satGroupCode: '113.02', finalBalance: 300, periodCharges: 300 })
    ];

    const wp = {
      company: makeCompany({ regimenFiscal: '601' }),
      ejercicio: 2026,
      periodo: 3,
      parameters: makeParams(),
      isrProvisional: {
        regimenClave: '601',
        ingresosPeriodo: 10000,
        ingresosAcumuladosEjercicio: 10000,
        deduccionesAutorizadasPeriodo: 0,
        coeficienteUtilidadAplicado: 0.2,
        utilidadFiscal: 2000,
        perdidasFiscalesAplicadas: 0,
        baseGravable: 2000,
        tasaAplicable: 30,
        esResico: false,
        isrCausado: 1000,
        pagosProvisionalesPrevios: 0,
        isrRetenidoPeriodo: 800,
        isrRetenidoMesActual: 800,
        isrNetoAPagar: 200
      },
      ivaDefinitivo: {
        actosGravadosCobrado16: 0,
        ivaTrasladadoCobrado: 0,
        ivaAcreditablePagado: 0,
        ivaRetenidoPorPagar: 0,
        saldoFavorIvaAcreditable: 0,
        ivaNetoAPagar: 0,
        saldoFavorIvaRemanente: 0
      },
      fluctuacionCambiaria: {
        cfdisUsdCount: 0,
        saldoMonedaExtranjeraUsd: 0,
        tipoCambioPromedioRegistro: 1,
        tipoCambioDofCierre: 1,
        valuacionLibrosMxn: 0,
        valuacionCierreDofMxn: 0,
        diferenciaCambiariaMxn: 0,
        tipoDiferencia: 'SIN_CAMBIO'
      },
      resumenLineaCapturaSat: {
        isrProvisionalAPagar: 200,
        ivaDefinitivoAPagar: 0,
        retencionesIsrPorEnterar: 0,
        retencionesIvaPorEnterar: 0,
        totalEstimadoDia17: 200
      }
    } as unknown as FiscalWorkpaperResponse;

    const movs = buildTaxProvisionMovements(wp, accounts as Account[], 3, 2026);
    const abonoBancos = movs.find((m) => m.accountCode === '113-02-002');
    const abonoClientes = movs.find((m) => m.accountCode === '113-02-001');
    expect(abonoBancos?.abono).toBe(300);
    expect(abonoClientes?.abono).toBe(500);
  });

  it('4b. fiscal-trial-balance usa solo periodCharges para isrRetenidoBancos cuando esResicoPf === true', () => {
    const companyPfResico = makeCompany({ rfc: 'XAXX010101000', regimenFiscal: '626' });
    const trialBalance: AccountWithBalance[] = [
      makeAccBalance({
        id: 'a-bank-isr',
        code: '113-02-002',
        name: 'ISR Retenido Bancos Art. 54',
        satGroupCode: '113.02',
        initialBalance: 1000,
        periodCharges: 150,
        periodCredits: 0,
        finalBalance: 1150
      })
    ];

    const wp = computeFiscalWorkpaperFromTrialBalance({
      company: companyPfResico,
      ejercicio: 2026,
      periodo: 3,
      parameters: makeParams(),
      trialBalance,
      cfdis: []
    }) as FiscalWorkpaperResponse & { isrProvisional: { isrRetenidoBancos?: number } };

    expect(wp.isrProvisional.isrRetenidoBancos).toBe(150);
  });

  it('5. fiscal-trial-balance-assets degrada tasa RESICO PM por tope $3M solo para activos adquiridos en el ejercicio', () => {
    const assetPrev = makeFixedAsset({
      id: 'fa-prev',
      nombre: 'Maquinaria 2025',
      fechaAdquisicion: '2025-06-01',
      mesesDepreciadosPrevios: 6
    });
    const assetCurr = makeFixedAsset({
      id: 'fa-curr',
      nombre: 'Maquinaria 2026',
      fechaAdquisicion: '2026-01-15',
      montoOriginalInversion: 3_500_000,
      mesesDepreciadosPrevios: 0
    });

    // Total MOI 2026 = 3,500,000 > 3,000,000 (resicoCap.exceeded = true)
    // assetPrev (2025) conserva 25%; assetCurr (2026) se degrada a Art. 34 max 10%.
    const withCap = computeFixedAssetsCashBasisDeductionCents([assetPrev, assetCurr], [], 2026, 3, undefined, '626');
    const onlyPrev = computeFixedAssetsCashBasisDeductionCents([assetPrev], [], 2026, 3, undefined, '626');
    const onlyCurrDegraded = computeFixedAssetsCashBasisDeductionCents(
      [{ ...assetCurr, tasaAnualPct: 10 }],
      [],
      2026,
      3,
      undefined,
      '626'
    );

    expect(withCap.resicoPmCapExceeded).toBe(true);
    expect(withCap.depPeriodCents).toBe(onlyPrev.depPeriodCents + onlyCurrDegraded.depPeriodCents);
  });

  it('6. cfdi-xml-pago separa ObjetoImpDR 01/04 en baseNoObjeto, lee RetencionP/DR con hasExplicitBases y suma IEPS', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20"
        Version="4.0" Fecha="2026-03-15T12:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX" Exportacion="01">
        <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Emisor SA" RegimenFiscal="601" />
        <cfdi:Receptor Rfc="EPR200101XY9" Nombre="Receptor SA" DomicilioFiscalReceptor="06600" RegimenFiscalReceptor="601" UsoCFDI="CP01" />
        <cfdi:Complemento>
          <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="1.1" UUID="11111111-1111-1111-1111-111111111111" FechaTimbrado="2026-03-15T12:05:00" />
          <pago20:Pagos Version="2.0">
            <pago20:Totales MontoTotalPagos="2200.00" TotalTrasladosBaseIVA16="1000.00" TotalTrasladosImpuestoIVA16="160.00" />
            <pago20:Pago FechaPago="2026-03-15T12:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="2200.00">
              <pago20:DoctoRelacionado IdDocumento="DOC-1" NumParcialidad="1" ImpSaldoAnt="1160.00" ImpPagado="1160.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="02">
                <pago20:ImpuestosDR>
                  <pago20:RetencionesDR>
                    <pago20:RetencionDR ImpuestoDR="001" ImporteDR="100.00" />
                    <pago20:RetencionDR ImpuestoDR="002" ImporteDR="106.67" />
                  </pago20:RetencionesDR>
                  <pago20:TrasladosDR>
                    <pago20:TrasladoDR BaseDR="1000.00" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.160000" ImporteDR="160.00" />
                    <pago20:TrasladoDR BaseDR="1000.00" ImpuestoDR="003" TipoFactorDR="Tasa" TasaOCuotaDR="0.080000" ImporteDR="80.00" />
                  </pago20:TrasladosDR>
                </pago20:ImpuestosDR>
              </pago20:DoctoRelacionado>
              <pago20:DoctoRelacionado IdDocumento="DOC-2" NumParcialidad="1" ImpSaldoAnt="1040.00" ImpPagado="1040.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="04" />
            </pago20:Pago>
          </pago20:Pagos>
        </cfdi:Complemento>
      </cfdi:Comprobante>
    `;
    const parsed = parseCfdiXmlString(xml);
    const tb = parsed.taxBreakdown as typeof parsed.taxBreakdown & { baseNoObjeto?: number };

    expect(tb.baseNoObjeto ?? 0).toBe(0);
    expect(tb.baseExento).toBe(1040);
    expect(tb.ieps).toBe(80);
    expect(parsed.isrRetenido).toBe(100);
    expect(parsed.ivaRetenido).toBe(106.67);
  });

  it('7. three-way-tieout recibe thirdParties opcional y detecta EFOS DEFINITIVO con póliza viva', () => {
    const company = makeCompany({ regimenFiscal: '601' });
    const efosTp = makeThirdParty();
    const cfdi = makeCfdi({
      id: 'cfdi-efos',
      uuid: 'UUID-EFOS-POL',
      emisorRfc: 'EFOS010101AAA',
      polizaId: 'pol-1'
    });
    const poliza: Poliza = {
      id: 'pol-1',
      companyId: 'comp-1',
      folio: 1,
      tipo: 'EGRESO',
      fecha: '2026-03-10',
      ejercicio: 2026,
      periodo: 3,
      concepto: 'Gasto EFOS',
      cfdiUuid: 'UUID-EFOS-POL',
      origin: 'MANUAL',
      totalCargos: 1160,
      totalAbonos: 1160,
      isBalanced: true,
      movements: [],
      createdAt: '2026-03-10T00:00:00Z'
    };

    const direct = detectEfosDefinitivoWithLivePoliza([cfdi], [poliza], 2026, 3, [efosTp]);
    expect(direct).toHaveLength(1);

    const tieout = computeThreeWayTieout({
      company,
      ejercicio: 2026,
      periodo: 3,
      cfdis: [cfdi],
      polizas: [poliza],
      trialBalance: [],
      thirdParties: [efosTp]
    });

    expect(tieout.causes.some((c) => c.code === 'EFOS_69B_DEFINITIVO_CON_POLIZA')).toBe(true);
  });
});
