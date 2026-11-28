import { describe, expect, it } from 'bun:test';
import {
  ART_96_BRACKETS_2025,
  ART_96_BRACKETS_2026,
  ART_152_ANNUAL_BRACKETS_2025,
  ART_152_ANNUAL_BRACKETS_2026,
  calculateArt152AnnualPfIsr
} from '../src/shared/engine/art106-tax.engine';
import { computeCashBasisFiscalSummary } from '../src/shared/engine/cash-basis-fiscal.engine';
import {
  computeFiscalWorkpaperFromTrialBalance,
  computeUpdatedFiscalLossesCents
} from '../src/shared/engine/fiscal.engine';
import { computeFixedAssetsCashBasisDeductionCents } from '../src/shared/engine/fiscal-trial-balance-assets.helper';
import { isNonCfdiCashDeductionAccount } from '../src/shared/engine/fiscal-trial-balance.helper';
import { buildFixedAssetDisposalPolizaPlan } from '../src/shared/engine/fixed-assets-disposal';
import {
  OFFICIAL_DOF_EXCHANGE_RATES,
  calculateInpcFactor,
  getOfficialDofExchangeRate
} from '../src/shared/sat-inpc-catalog';
import type {
  Account,
  AccountWithBalance,
  CfdiDocument,
  Company,
  FixedAssetRecord,
  TaxParametersRecord,
  ThirdPartyRecord
} from '../src/shared/types';

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp-1',
    name: 'Empresa Prueba SA de CV',
    rfc: 'EPR200101XY9',
    regimenFiscal: '601',
    codigoPostal: '06600',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2025,
    currentPeriod: 3,
    createdAt: '2025-01-01T00:00:00Z',
    ...overrides
  };
}

function makeParams(overrides: Partial<TaxParametersRecord> = {}): TaxParametersRecord {
  return {
    companyId: 'comp-1',
    ejercicio: 2025,
    periodo: 3,
    coeficienteUtilidad: 0.2,
    perdidasFiscalesPendientes: 0,
    pagosProvisionalesAnteriores: 0,
    saldoFavorIvaAnterior: 0,
    tipoCambioDofCierre: 19.5,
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
    fecha: '2025-03-10T10:00:00',
    claveProdServ: '80111600',
    createdAt: '2025-03-10T10:00:00Z',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 10000,
    descuento: 0,
    ivaTrasladado: 1600,
    ivaRetenido: 0,
    isrRetenido: 0,
    total: 11600,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    conceptoPrincipal: 'Servicios profesionales',
    statusSat: 'VIGENTE',
    polizaId: null,
    xmlRaw: '',
    ...overrides
  };
}

function makeAsset(overrides: Partial<FixedAssetRecord> = {}): FixedAssetRecord {
  return {
    id: 'fa-1',
    companyId: 'comp-1',
    codigo: 'AF-001',
    nombre: 'Equipo de Cómputo',
    categoria: 'COMPUTO_30',
    fechaAdquisicion: '2025-01-10',
    cfdiUuid: null,
    montoOriginalInversion: 100000,
    tasaAnualPct: 50,
    mesesDepreciadosPrevios: 0,
    inpcAdquisicion: 138.343,
    inpcMedioPeriodo: 140.405,
    cuentaActivoCode: '156-01-001',
    cuentaDepAcumCode: '171-01-001',
    cuentaGastoDepCode: '601-01-006',
    estatus: 'ACTIVO',
    createdAt: '2025-01-10T00:00:00Z',
    ...overrides
  };
}

function makeAccount(overrides: Partial<AccountWithBalance> = {}): AccountWithBalance {
  return {
    id: 'acc-1',
    companyId: 'comp-1',
    code: '118-01-001',
    name: 'IVA Acreditable Pagado',
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    parentCode: null,
    currency: 'MXN',
    satGroupCode: '118.01',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0,
    ...overrides
  };
}

describe('Ronda 18 Ola 2 — Fiscal Engines, Art. 57, RESICO PM, Art. 106/152 & Catalogs', () => {
  it('CR-03: Art. 57 two-step INPC factor, calendar inpcFirstUpdateMonth (1..12), 10-year expiration & customInpcEntries', () => {
    const inpcTarget = 140.405; // June 2025
    // July 2023 = 129.951, Dec 2023 = 133.298 -> factor1 = 1.0257, factor2 = 1.0533
    const f1 = calculateInpcFactor(129.951, 133.298);
    const f2 = calculateInpcFactor(133.298, inpcTarget);
    const expectedTwoStep = Math.round(Math.round(100_000 * 100 * f1) * f2);

    const twoStepCents = computeUpdatedFiscalLossesCents(
      [{ lossYear: 2023, remainingAmount: 100_000, inpcFirstUpdateMonth: 7 }],
      inpcTarget,
      2025
    );
    expect(twoStepCents).toBe(expectedTwoStep);

    // 10-year expiration: 2014 expired in 2025 (11 years), 2015 still valid in 2025 (10 years)
    const expiredCents = computeUpdatedFiscalLossesCents(
      [{ lossYear: 2014, remainingAmount: 50_000 }],
      inpcTarget,
      2025
    );
    expect(expiredCents).toBe(0);

    const valid10YrCents = computeUpdatedFiscalLossesCents(
      [{ lossYear: 2015, remainingAmount: 50_000 }],
      inpcTarget,
      2025
    );
    expect(valid10YrCents).toBeGreaterThan(5_000_000);

    // customInpcEntries override
    const customCents = computeUpdatedFiscalLossesCents(
      [{ lossYear: 2024, remainingAmount: 10_000, inpcFirstUpdateMonth: 12 }],
      140.0,
      2025,
      [{ year: 2024, month: 12, inpcValue: 135.0 }]
    );
    const customFactor = calculateInpcFactor(135.0, 140.0);
    expect(customCents).toBe(Math.round(10_000 * 100 * customFactor));
  });

  it('CR-06: surfaces DEFINITIVO EFOS 69-B warnings without altering ISR/IVA totals', () => {
    const company = makeCompany({ regimenFiscal: '626' });
    const cleanCfdi = makeCfdi({ id: 'c1', uuid: 'UUID-CLEAN', emisorRfc: 'PROV010101AAA', subtotal: 10000, ivaTrasladado: 1600, total: 11600 });
    const efosCfdi = makeCfdi({ id: 'c2', uuid: 'UUID-EFOS', emisorRfc: 'EFOS010101BBB', subtotal: 5000, ivaTrasladado: 800, total: 5800 });
    const thirdParties: ThirdPartyRecord[] = [
      {
        id: 'tp-1',
        companyId: 'comp-1',
        rfc: 'EFOS010101BBB',
        nombre: 'EFOS SA',
        rol: 'PROVEEDOR',
        cuentaOperacionCode: '601-01-001',
        cuentaContrapartidaCode: '201-01-001',
        tipoTerceroDiot: '04',
        tipoOperacionDiot: '85',
        tasaIvaDefault: 16,
        estatus69B: 'DEFINITIVO_EFOS',
        updatedAt: '2025-03-10T10:00:00Z'
      }
    ];

    const cashWithEfos = computeCashBasisFiscalSummary({
      company, ejercicio: 2025, periodo: 3, cfdis: [cleanCfdi, efosCfdi], thirdParties
    });
    const cashWithoutWarning = computeCashBasisFiscalSummary({
      company, ejercicio: 2025, periodo: 3, cfdis: [cleanCfdi, efosCfdi]
    });
    expect(cashWithEfos.efos69bWarnings).toHaveLength(1);
    expect(cashWithEfos.efos69bWarnings[0]?.rfc).toBe('EFOS010101BBB');
    expect(cashWithEfos.deduccionesPeriodo).toBe(cashWithoutWarning.deduccionesPeriodo);
    expect(cashWithEfos.ivaAcreditablePagadoPeriodo).toBe(cashWithoutWarning.ivaAcreditablePagadoPeriodo);

    const wp = computeFiscalWorkpaperFromTrialBalance({
      company, ejercicio: 2025, periodo: 3, parameters: makeParams(),
      trialBalance: [], cfdis: [cleanCfdi, efosCfdi], thirdParties
    }) as ReturnType<typeof computeFiscalWorkpaperFromTrialBalance> & {
      efos69bWarnings?: unknown[];
      alerts?: string[];
    };
    expect(wp.efos69bWarnings).toHaveLength(1);
    expect(wp.alerts?.some((a) => a.includes('EFOS010101BBB'))).toBe(true);
    expect(wp.ivaDefinitivo.ivaAcreditablePagado).toBe(2400);
  });

  it('AL-03: PM 601 uses art5IvaBreakdown when prorationFactor < 1 and hasRecibidosCashActivity is true', () => {
    const company = makeCompany({ regimenFiscal: '601' });
    const emGrav = makeCfdi({
      id: 'em-1', uuid: 'UUID-EG', direction: 'EMITIDO', emisorRfc: company.rfc,
      receptorRfc: 'CLI010101AAA', subtotal: 60000, ivaTrasladado: 9600, total: 69600
    });
    const emExento = makeCfdi({
      id: 'em-2', uuid: 'UUID-EE', direction: 'EMITIDO', emisorRfc: company.rfc,
      receptorRfc: 'CLI010101BBB', subtotal: 40000, ivaTrasladado: 0, total: 40000,
      conceptoPrincipal: 'Servicio exento de IVA'
    });
    const recGrav = makeCfdi({ id: 'r1', uuid: 'UUID-RG', subtotal: 10000, ivaTrasladado: 1600, total: 11600, art5IvaClassification: 'GRAVADO' } as unknown as CfdiDocument);
    const recExento = makeCfdi({ id: 'r2', uuid: 'UUID-RE', subtotal: 5000, ivaTrasladado: 800, total: 5800, art5IvaClassification: 'EXENTO' } as unknown as CfdiDocument);
    const recMixto = makeCfdi({ id: 'r3', uuid: 'UUID-RM', subtotal: 10000, ivaTrasladado: 1600, total: 11600, art5IvaClassification: 'MIXTO' } as unknown as CfdiDocument);

    // TB 118 has 1600 + 800 + 1600 + 1000 (non-CFDI remainder) = 5000
    const tb: AccountWithBalance[] = [
      makeAccount({ id: 'a1', code: '118-01-001', satGroupCode: '118.01', periodCharges: 5000, finalBalance: 5000 }),
      makeAccount({ id: 'a2', code: '208-01-001', name: 'IVA Trasladado Cobrado', type: 'PASIVO', nature: 'ACREEDORA', satGroupCode: '208.01', periodCredits: 9600, finalBalance: 9600 })
    ];

    const wp = computeFiscalWorkpaperFromTrialBalance({
      company, ejercicio: 2025, periodo: 3, parameters: makeParams(),
      trialBalance: tb, cfdis: [emGrav, emExento, recGrav, recExento, recMixto]
    });
    // prorationFactor = 0.6; GRAVADO 1600 (100%) + EXENTO 0 + (MIXTO 1600 + non-CFDI 1000) * 0.6 = 1600 + 1560 = 3160
    expect(wp.ivaBreakdown?.prorationFactor).toBe(0.6);
    expect(wp.ivaDefinitivo.ivaAcreditablePagado).toBe(3160);
  });

  it('AL-04: passes company.regimenFiscal, surfaces resicoPmCapWarning & caps Art. 209 rates to Art. 34 when >$3M', () => {
    const company = makeCompany({ regimenFiscal: '626', rfc: 'RES200101XY9' });
    const assets: FixedAssetRecord[] = [
      makeAsset({ id: 'a1', categoria: 'COMPUTO_30', tasaAnualPct: 50, montoOriginalInversion: 3_600_000, fechaAdquisicion: '2025-01-10' })
    ];
    const capped = computeFixedAssetsCashBasisDeductionCents(assets, [], 2025, 3, undefined, '626');
    expect(capped.resicoPmCapExceeded).toBe(true);
    expect(capped.resicoPmCapWarning).toBeDefined();

    // At 30% (Art. 34 cap) vs 50% (Art. 209): 3,600,000 * 30% / 12 = 90,000 monthly base (vs 150,000 at 50%)
    const uncapped = computeFixedAssetsCashBasisDeductionCents(
      [makeAsset({ id: 'a2', categoria: 'COMPUTO_30', tasaAnualPct: 50, montoOriginalInversion: 1_800_000, fechaAdquisicion: '2025-01-10' })],
      [], 2025, 3, undefined, '626'
    );
    expect(uncapped.resicoPmCapExceeded).toBe(false);
    // Double the MOI but capped from 50% to 30% => 2 * (30/50) = 1.2x uncapped
    expect(Math.round((capped.depPeriodCents / uncapped.depPeriodCents) * 100) / 100).toBe(1.2);

    const wp = computeFiscalWorkpaperFromTrialBalance({
      company, ejercicio: 2025, periodo: 3, parameters: makeParams(),
      trialBalance: [], cfdis: [makeCfdi({ direction: 'EMITIDO', emisorRfc: company.rfc, subtotal: 100000, ivaTrasladado: 16000, total: 116000 })],
      fixedAssets: assets
    }) as ReturnType<typeof computeFiscalWorkpaperFromTrialBalance> & { resicoPmCapWarning?: string };
    expect(wp.resicoPmCapWarning).toContain('3,000,000.00');
  });

  it('ME-04: 601-01-012 non-CFDI account, BajaIvaRatePct 8%, and OFFICIAL_DOF_EXCHANGE_RATES 2025-2026', () => {
    expect(isNonCfdiCashDeductionAccount(makeAccount({ code: '601-01-012', name: 'Otros gastos no CFDI', type: 'GASTOS', satGroupCode: '' }))).toBe(true);

    const accounts: Account[] = [
      { id: '1', companyId: 'c1', code: '102-01-001', name: 'Bancos', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, parentCode: null, currency: 'MXN', initialBalance: 0, satGroupCode: '102.01' },
      { id: '2', companyId: 'c1', code: '156-01-001', name: 'Equipo de Cómputo', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, parentCode: null, currency: 'MXN', initialBalance: 0, satGroupCode: '156.01' },
      { id: '3', companyId: 'c1', code: '171-01-001', name: 'Dep Acum', type: 'ACTIVO', nature: 'ACREEDORA', level: 3, isAffectable: true, parentCode: null, currency: 'MXN', initialBalance: 0, satGroupCode: '171.01' },
      { id: '4', companyId: 'c1', code: '208-01-001', name: 'IVA Trasladado Cobrado', type: 'PASIVO', nature: 'ACREEDORA', level: 3, isAffectable: true, parentCode: null, currency: 'MXN', initialBalance: 0, satGroupCode: '208.01' },
      { id: '5', companyId: 'c1', code: '702-01-001', name: 'Otros Productos', type: 'INGRESOS', nature: 'ACREEDORA', level: 3, isAffectable: true, parentCode: null, currency: 'MXN', initialBalance: 0, satGroupCode: '702.01' },
      { id: '6', companyId: 'c1', code: '701-01-001', name: 'Otros Gastos', type: 'GASTOS', nature: 'DEUDORA', level: 3, isAffectable: true, parentCode: null, currency: 'MXN', initialBalance: 0, satGroupCode: '701.01' }
    ];
    const plan8 = buildFixedAssetDisposalPolizaPlan({
      asset: makeAsset({ mesesDepreciadosPrevios: 12 }), accounts, fechaBaja: '2025-06-15', precioVenta: 50000, ivaRatePct: 8
    });
    expect(plan8.ivaTrasladado).toBe(4000);
    expect(plan8.totalCobro).toBe(54000);
    expect(plan8.isBalanced).toBe(true);

    expect(OFFICIAL_DOF_EXCHANGE_RATES[2025]?.[12] ?? 0).toBeGreaterThan(17);
    expect(OFFICIAL_DOF_EXCHANGE_RATES[2026]?.[10] ?? 0).toBeGreaterThan(16);
    expect(getOfficialDofExchangeRate(2025, 12)).toBe(OFFICIAL_DOF_EXCHANGE_RATES[2025]![12]!);
    expect(getOfficialDofExchangeRate(2026, 6)).toBe(OFFICIAL_DOF_EXCHANGE_RATES[2026]![6]!);
  });

  it('ME-03: lowerLimit on ART_96_BRACKETS_2025/2026 and ART_152_ANNUAL_BRACKETS_2025/2026 + calculateArt152AnnualPfIsr', () => {
    for (const brackets of [ART_96_BRACKETS_2025, ART_96_BRACKETS_2026, ART_152_ANNUAL_BRACKETS_2025, ART_152_ANNUAL_BRACKETS_2026]) {
      expect(brackets).toHaveLength(11);
      expect(brackets[0]?.lowerLimit).toBe(0.01);
      for (let i = 1; i < brackets.length; i++) {
        expect(brackets[i]!.lowerLimit).toBe(Number((brackets[i - 1]!.limit + 0.01).toFixed(2)));
      }
    }
    const res25 = calculateArt152AnnualPfIsr(100_000 * 100, 2025);
    expect(res25.isrCents).toBeGreaterThan(0);
    expect(res25.bracketDetail?.lowerLimit).toBe(75984.56);

    const res26 = calculateArt152AnnualPfIsr(100_000 * 100, 2026);
    expect(res26.isrCents).toBeGreaterThan(0);
    expect(res26.isrCents).toBeLessThan(res25.isrCents);
  });
});
