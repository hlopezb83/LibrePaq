import './setup-test-db';
import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createAccountRecord,
  createCompanyRecord,
  createPolizaTransaction,
  deleteCompanyRecord,
  getAccounts,
  getFiscalWorkpaperReport,
  getTaxParameters,
  saveTaxParameters
} from '../src/server/db';
import { getYtd113IsrCharges } from '../src/server/repositories/fiscal-ytd113.repo';
import { mapSupabaseTaxParamRow } from '../src/lib/supabase/supabase-fiscal-workpaper-helpers';
import {
  computeAnnualFixedAssetFiscalDeduction,
  computeDisposedAssetsBookValueOffset
} from '../src/shared/engine/annual-tax-assets.helper';
import { computeAnnualTaxSummary } from '../src/shared/engine/annual-tax.engine';
import {
  buildPersistableTaxParams,
  mergeSavedTaxParamsOntoCarryforward
} from '../src/shared/engine/fiscal-params-carryforward.helper';
import { computeFiscalWorkpaperFromTrialBalance } from '../src/shared/engine/fiscal-trial-balance.engine';
import { buildTaxProvisionMovements } from '../src/shared/engine/tax-provision.engine';
import type {
  AccountWithBalance,
  CfdiDocument,
  Company,
  FixedAssetRecord,
  TaxParametersRecord
} from '../src/shared/types';

const ROOT = join(import.meta.dir, '..');

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp_r24_o2',
    name: 'Fiscal R24 SA de CV',
    rfc: 'FR2260101AA1',
    regimenFiscal: '601',
    codigoPostal: '06700',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2026,
    currentPeriod: 3,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeParams(overrides: Partial<TaxParametersRecord> = {}): TaxParametersRecord {
  return {
    companyId: 'comp_r24_o2',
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

function makeAcc(
  code: string,
  name: string,
  type: AccountWithBalance['type'] = 'ACTIVO',
  satGroupCode?: string,
  finalBalance = 0,
  periodCharges = 0,
  periodCredits = 0
): AccountWithBalance {
  return {
    id: `acc_${code}`,
    companyId: 'comp_r24_o2',
    code,
    name,
    parentCode: null,
    type,
    nature: type === 'ACTIVO' || type === 'COSTOS' || type === 'GASTOS' ? 'DEUDORA' : 'ACREEDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: satGroupCode ?? code.slice(0, 3),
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
    id: 'cfdi_r24',
    companyId: 'comp_r24_o2',
    uuid: 'AAAA1111-1111-4111-8111-111111111111',
    fecha: '2026-03-15',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'PROV010101AA1',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'FR2260101AA1',
    receptorNombre: 'Fiscal R24 SA de CV',
    conceptoPrincipal: 'Servicios',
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
    polizaId: null,
    xmlRaw: '',
    ...overrides
  };
}

describe('Ronda 24 Ola 2 — Motores Fiscales SAT 2026', () => {
  const createdCompanyIds: string[] = [];

  afterAll(() => {
    for (const id of createdCompanyIds) {
      deleteCompanyRecord(id);
    }
  });

  test('[INT-03] getYtd113IsrCharges y Supabase helper excluyen 113-02-002 (Art. 54) para evitar doble conteo', () => {
    const comp = createCompanyRecord({
      name: 'Int03 Bancos SA',
      rfc: 'I03260101AA1',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 2
    });
    createdCompanyIds.push(comp.id);

    const accs = getAccounts(comp.id);
    const acc102 = accs.find((a) => a.code === '102-01-001')!;
    const acc401 = accs.find((a) => a.code === '401-01-001')!;
    const acc113Cli = accs.find((a) => a.code === '113-02-001')!;
    const acc113Bank =
      accs.find((a) => a.code === '113-02-002') ??
      createAccountRecord({
        companyId: comp.id,
        code: '113-02-002',
        name: 'ISR Retenido por Bancos Art. 54 LISR',
        parentCode: acc113Cli.parentCode,
        type: 'ACTIVO',
        nature: 'DEUDORA',
        level: 3,
        isAffectable: true,
        satGroupCode: '113.02',
        initialBalance: 0
      });

    saveTaxParameters(comp.id, 2026, { periodo: 1, coeficienteUtilidad: 0.2, tipoCambioDofCierre: 19.5 });

    createPolizaTransaction({
      companyId: comp.id,
      tipo: 'INGRESO',
      fecha: '2026-01-20',
      ejercicio: 2026,
      periodo: 1,
      concepto: 'Intereses y retenciones Enero',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: acc102.id, cargo: 97_500, abono: 0, referencia: 'R1', concepto: 'Cobro' },
        { accountId: acc113Cli.id, cargo: 2_000, abono: 0, referencia: 'R1', concepto: 'ISR retenido clientes' },
        { accountId: acc113Bank.id, cargo: 500, abono: 0, referencia: 'R1', concepto: 'ISR retenido banco Art 54' },
        { accountId: acc401.id, cargo: 0, abono: 100_000, referencia: 'R1', concepto: 'Ingreso' }
      ]
    });

    // getYtd113IsrCharges solo debe sumar 113-02-001 ($2,000), excluyendo 113-02-002 ($500)
    expect(getYtd113IsrCharges(comp.id, 2026, 2)).toBe(2_000);

    const wpFeb = getFiscalWorkpaperReport(comp.id, 2026, 2);
    // $2,000 (clientes) + $500 (bancos Art. 54) = $2,500 (antes sumaba $3,000 por doble conteo)
    expect(wpFeb.isrProvisional.isrRetenidoPeriodo).toBe(2_500);
    expect((wpFeb.isrProvisional as { isrRetenidoBancos?: number }).isrRetenidoBancos).toBe(500);

    const helperSrc = readFileSync(
      join(ROOT, 'src/lib/supabase/supabase-fiscal-workpaper-helpers.ts'),
      'utf8'
    );
    expect(helperSrc).toContain('!isBankIsrRetentionAccount(a)');
  });

  test('[INT-04] computeFiscalWorkpaperFromTrialBalance propaga art5IvaBreakdown y tax-provision cancela 118 -> 601-01-012 sin doble conteo', () => {
    // Caso A: PM 601 con prorrata < 1 y CFDI recibido EXENTO (5000 en 118: 1600 gravado + 800 exento + 1600 mixto + 1000 non-CFDI)
    const pm = makeCompany({ regimenFiscal: '601' });
    const emGrav = makeCfdi({
      id: 'em1', uuid: 'U-EM1', direction: 'EMITIDO', emisorRfc: pm.rfc, receptorRfc: 'CLI010101AA1',
      subtotal: 60_000, ivaTrasladado: 9_600, total: 69_600
    });
    const emExento = makeCfdi({
      id: 'em2', uuid: 'U-EM2', direction: 'EMITIDO', emisorRfc: pm.rfc, receptorRfc: 'CLI010101BB1',
      subtotal: 40_000, ivaTrasladado: 0, total: 40_000, conceptoPrincipal: 'Servicio exento de IVA'
    });
    const recGrav = makeCfdi({ id: 'r1', uuid: 'U-R1', subtotal: 10_000, ivaTrasladado: 1_600, total: 11_600, art5IvaClassification: 'GRAVADO' } as unknown as CfdiDocument);
    const recExento = makeCfdi({ id: 'r2', uuid: 'U-R2', subtotal: 5_000, ivaTrasladado: 800, total: 5_800, art5IvaClassification: 'EXENTO' } as unknown as CfdiDocument);
    const recMixto = makeCfdi({ id: 'r3', uuid: 'U-R3', subtotal: 10_000, ivaTrasladado: 1_600, total: 11_600, art5IvaClassification: 'MIXTO' } as unknown as CfdiDocument);

    const tbPm: AccountWithBalance[] = [
      makeAcc('801-01-001', 'ISR del Ejercicio', 'GASTOS', '611.01'),
      makeAcc('213-01-002', 'ISR por Pagar', 'PASIVO', '213.03'),
      makeAcc('208-01-001', 'IVA Trasladado Cobrado', 'PASIVO', '208.01', 9_600, 0, 9_600),
      makeAcc('118-01-001', 'IVA Acreditable Pagado', 'ACTIVO', '118.01', 5_000, 5_000, 0),
      makeAcc('213-01-001', 'IVA por Pagar', 'PASIVO', '213.01'),
      makeAcc('113-01-001', 'IVA a Favor', 'ACTIVO', '113.01'),
      makeAcc('601-01-012', 'IVA No Acreditable Art. 5 LIVA', 'GASTOS', '601.84')
    ];

    const wpPm = computeFiscalWorkpaperFromTrialBalance({
      company: pm, ejercicio: 2026, periodo: 3, parameters: makeParams(),
      trialBalance: tbPm, cfdis: [emGrav, emExento, recGrav, recExento, recMixto]
    });
    expect(wpPm.art5IvaBreakdown).toBeDefined();
    expect(wpPm.art5IvaBreakdown?.ivaExentoNoAcreditable).toBe(800);
    expect(wpPm.ivaDefinitivo.ivaAcreditablePagado).toBe(3_160);

    const movsPm = buildTaxProvisionMovements(wpPm, tbPm, 3, 2026, { capIva118ToBookBalance: true });
    // 3160 acreditable + 1840 no acreditable (800 exento + 1040 mixto/non-cfdi) = 5000 exacto en 118
    expect(movsPm.find((m) => m.accountCode === '601-01-012')?.cargo).toBe(1_840);
    const total118Pm = movsPm.filter((m) => m.accountCode === '118-01-001').reduce((s, m) => s + m.abono, 0);
    expect(total118Pm).toBe(5_000);

    // Caso B: RESICO PM (flujo) con prorationFactor = 1 pero un CFDI etiquetado EXENTO (800)
    const resico = makeCompany({ regimenFiscal: '626' });
    const tbResico: AccountWithBalance[] = [
      makeAcc('801-01-001', 'ISR del Ejercicio', 'GASTOS', '611.01'),
      makeAcc('213-01-002', 'ISR por Pagar', 'PASIVO', '213.03'),
      makeAcc('208-01-001', 'IVA Trasladado Cobrado', 'PASIVO', '208.01', 9_600, 0, 9_600),
      makeAcc('118-01-001', 'IVA Acreditable Pagado', 'ACTIVO', '118.01', 2_400, 2_400, 0),
      makeAcc('213-01-001', 'IVA por Pagar', 'PASIVO', '213.01'),
      makeAcc('113-01-001', 'IVA a Favor', 'ACTIVO', '113.01'),
      makeAcc('601-01-012', 'IVA No Acreditable Art. 5 LIVA', 'GASTOS', '601.84')
    ];
    const wpResico = computeFiscalWorkpaperFromTrialBalance({
      company: resico, ejercicio: 2026, periodo: 3, parameters: makeParams(),
      trialBalance: tbResico, cfdis: [emGrav, recGrav, recExento]
    });
    expect(wpResico.art5IvaBreakdown?.ivaExentoNoAcreditable).toBe(800);
    const movsResico = buildTaxProvisionMovements(wpResico, tbResico, 3, 2026, { capIva118ToBookBalance: true });
    expect(movsResico.find((m) => m.accountCode === '601-01-012')?.cargo).toBe(800);
    const total118Resico = movsResico.filter((m) => m.accountCode === '118-01-001').reduce((s, m) => s + m.abono, 0);
    expect(total118Resico).toBe(2_400);
  });

  test('[INT-05] PM 601 enajenación compensa valor neto contable con disposedAssetsNetBookValue sin doble deducción ni romper RESICO PM', () => {
    // MOI 100,000, tasa 30%, adquirido 2024-08 -> 16 meses antes de 2026 (depAcum = 40,000, netBook = 60,000), baja 2026-01-15
    const assetSold: FixedAssetRecord = {
      id: 'fa_sale',
      companyId: 'comp_r24_o2',
      codigo: 'AF-10',
      nombre: 'Equipo de cómputo',
      categoria: 'COMPUTO_30',
      fechaAdquisicion: '2024-08-10',
      cfdiUuid: 'UUID-AF-10',
      montoOriginalInversion: 100_000,
      tasaAnualPct: 30,
      mesesDepreciadosPrevios: 16,
      inpcAdquisicion: 140.0,
      inpcMedioPeriodo: 140.0,
      cuentaActivoCode: '156-01-001',
      cuentaDepAcumCode: '171-01-001',
      cuentaGastoDepCode: '601-01-006',
      estatus: 'BAJA',
      fechaBaja: '2026-01-15',
      precioVenta: 80_000,
      createdAt: '2024-08-10T00:00:00Z'
    };

    const offset = computeDisposedAssetsBookValueOffset([assetSold], 2026);
    expect(offset).toBe(60_000);
    // Obsolescencia (precioVenta = 0) y UUID ya deducido en XML no suman offset
    expect(computeDisposedAssetsBookValueOffset([{ ...assetSold, precioVenta: 0 }], 2026)).toBe(0);
    expect(computeDisposedAssetsBookValueOffset([assetSold], 2026, new Set(['UUID-AF-10']))).toBe(0);

    const pmComp = makeCompany({ regimenFiscal: '601' });
    // Póliza de venta registró utilidad contable +20,000 (80,000 - 60,000) en 702-01-001
    const tb = [makeAcc('702-01-001', 'Utilidad en venta de activo', 'INGRESOS', '702.01', 20_000)];

    // Caso factor 1.0000 -> deducción fiscal 60,000, offset 60,000 => utilidadFiscal = +20,000
    const dedF1 = computeAnnualFixedAssetFiscalDeduction([assetSold], 2026, [{ year: 2026, month: 1, inpcValue: 140.0 }]);
    expect(dedF1).toBe(60_000);
    const annualF1 = computeAnnualTaxSummary({
      company: pmComp,
      ejercicio: 2026,
      trialBalance: tb,
      monthlyBalancesByPeriod: [],
      fixedAssetsFiscalDeduction: dedF1,
      disposedAssetsNetBookValue: offset,
      paymentsProvisioned: 0,
      inputs: { inpcCierreAnterior: 143.042, inpcCierreActual: 143.042 }
    });
    expect(annualF1.reconciliation.utilidadFiscal).toBe(20_000);

    // Caso factor 1.0500 (147 / 140 = 1.05) -> deducción fiscal 63,000, offset 60,000 => utilidadFiscal = +17,000
    const dedF105 = computeAnnualFixedAssetFiscalDeduction([assetSold], 2026, [{ year: 2026, month: 1, inpcValue: 147.0 }]);
    expect(dedF105).toBe(63_000);
    const annualF105 = computeAnnualTaxSummary({
      company: pmComp,
      ejercicio: 2026,
      trialBalance: tb,
      monthlyBalancesByPeriod: [],
      fixedAssetsFiscalDeduction: dedF105,
      disposedAssetsNetBookValue: offset,
      paymentsProvisioned: 0,
      inputs: { inpcCierreAnterior: 143.042, inpcCierreActual: 143.042 }
    });
    expect(annualF105.reconciliation.utilidadFiscal).toBe(17_000);

    // RESICO PM con cashOverride: venta CFDI 80,000 entra como ingreso bruto y NO aplica offset contable
    const resicoComp = makeCompany({ regimenFiscal: '626' });
    const saleCfdi = makeCfdi({
      direction: 'EMITIDO',
      emisorRfc: resicoComp.rfc,
      receptorRfc: 'CLI010101AA1',
      subtotal: 80_000,
      ivaTrasladado: 12_800,
      total: 92_800
    });
    const annualResico = computeAnnualTaxSummary({
      company: resicoComp,
      ejercicio: 2026,
      trialBalance: tb,
      monthlyBalancesByPeriod: [],
      fixedAssetsFiscalDeduction: dedF105,
      disposedAssetsNetBookValue: offset,
      paymentsProvisioned: 0,
      inputs: {},
      cfdis: [saleCfdi]
    });
    expect(annualResico.reconciliation.utilidadFiscal).toBe(17_000);
  });

  test('[INT-06] Override explícito a $0.00 en pagosProvisionalesAnteriores y saldoFavorIvaAnterior para periodo > 1', () => {
    const autoCarried = makeParams({
      periodo: 2,
      pagosProvisionalesAnteriores: 6_000,
      saldoFavorIvaAnterior: 1_500
    });

    // Capturar 0 explícito cuando autoCarried > 0 marca override = true y guarda 0
    const persistedZero = buildPersistableTaxParams({
      companyId: autoCarried.companyId,
      ejercicio: 2026,
      targetPeriod: 2,
      input: { pagosProvisionalesAnteriores: 0, saldoFavorIvaAnterior: 0 },
      autoCarried
    });
    expect(persistedZero.pagosProvisionalesAnteriores).toBe(0);
    expect(persistedZero.saldoFavorIvaAnterior).toBe(0);
    expect(persistedZero.overridePagosAnteriores).toBe(true);
    expect(persistedZero.overrideSaldoFavorIva).toBe(true);

    // mergeSavedTaxParamsOntoCarryforward respeta 0 cuando override === true
    const mergedZero = mergeSavedTaxParamsOntoCarryforward(autoCarried, persistedZero, 2);
    expect(mergedZero.pagosProvisionalesAnteriores).toBe(0);
    expect(mergedZero.saldoFavorIvaAnterior).toBe(0);

    // Filas antiguas sin bandera override (undefined -> false) y valor 0 siguen usando arrastre automático
    const legacyRow = mapSupabaseTaxParamRow('comp_r24_o2', 2026, 2, {
      coeficiente_utilidad: 0.2,
      pagos_provisionales_anteriores: 0,
      saldo_favor_iva_anterior: 0
    });
    expect(legacyRow.overridePagosAnteriores).toBe(false);
    expect(legacyRow.overrideSaldoFavorIva).toBe(false);
    const mergedLegacy = mergeSavedTaxParamsOntoCarryforward(autoCarried, legacyRow, 2);
    expect(mergedLegacy.pagosProvisionalesAnteriores).toBe(6_000);
    expect(mergedLegacy.saldoFavorIvaAnterior).toBe(1_500);

    // End-to-end SQLite saveTaxParameters + getTaxParameters + getFiscalWorkpaperReport
    const comp = createCompanyRecord({
      name: 'Int06 Override Cero SA',
      rfc: 'I06260101AA1',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 2
    });
    createdCompanyIds.push(comp.id);
    const accs = getAccounts(comp.id);
    const acc102 = accs.find((a) => a.code === '102-01-001')!;
    const acc401 = accs.find((a) => a.code === '401-01-001')!;
    const acc118 = accs.find((a) => a.code === '118-01-001')!;

    saveTaxParameters(comp.id, 2026, { periodo: 1, coeficienteUtilidad: 0.2, tipoCambioDofCierre: 19.5 });
    // P1: venta 100,000 -> ISR P1 = 6,000; gasto IVA pagado 1,500 -> saldo favor IVA P1 = 1,500
    createPolizaTransaction({
      companyId: comp.id,
      tipo: 'INGRESO',
      fecha: '2026-01-15',
      ejercicio: 2026,
      periodo: 1,
      concepto: 'Venta y gasto P1',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: acc102.id, cargo: 98_500, abono: 0, referencia: 'M1', concepto: 'Neto' },
        { accountId: acc118.id, cargo: 1_500, abono: 0, referencia: 'M1', concepto: 'IVA pagado' },
        { accountId: acc401.id, cargo: 0, abono: 100_000, referencia: 'M1', concepto: 'Venta' }
      ]
    });

    const p2Auto = getTaxParameters(comp.id, 2026, 2);
    expect(p2Auto.pagosProvisionalesAnteriores).toBe(6_000);
    expect(p2Auto.saldoFavorIvaAnterior).toBe(1_500);

    // Usuario captura explícitamente $0.00 en ambos campos para Periodo 2
    const p2SavedZero = saveTaxParameters(comp.id, 2026, {
      periodo: 2,
      coeficienteUtilidad: 0.2,
      pagosProvisionalesAnteriores: 0,
      saldoFavorIvaAnterior: 0,
      tipoCambioDofCierre: 20.0
    });
    expect(p2SavedZero.pagosProvisionalesAnteriores).toBe(0);
    expect(p2SavedZero.saldoFavorIvaAnterior).toBe(0);
    expect(p2SavedZero.overridePagosAnteriores).toBe(true);
    expect(p2SavedZero.overrideSaldoFavorIva).toBe(true);

    // Actualizar solo TC DOF conserva el override a $0.00
    const p2AfterTc = saveTaxParameters(comp.id, 2026, {
      periodo: 2,
      tipoCambioDofCierre: 20.25
    });
    expect(p2AfterTc.pagosProvisionalesAnteriores).toBe(0);
    expect(p2AfterTc.saldoFavorIvaAnterior).toBe(0);
    expect(p2AfterTc.tipoCambioDofCierre).toBe(20.25);

    // Si regresa a los valores del arrastre automático, limpia override
    const p2Reset = saveTaxParameters(comp.id, 2026, {
      periodo: 2,
      pagosProvisionalesAnteriores: 6_000,
      saldoFavorIvaAnterior: 1_500
    });
    expect(p2Reset.pagosProvisionalesAnteriores).toBe(6_000);
    expect(p2Reset.saldoFavorIvaAnterior).toBe(1_500);
    expect(p2Reset.overridePagosAnteriores).toBe(false);
    expect(p2Reset.overrideSaldoFavorIva).toBe(false);
  });
});
