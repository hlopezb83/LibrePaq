import './setup-test-db';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { annualTaxClient } from '../src/lib/annual-tax-client';
import { setClientReadOnlyMode } from '../src/lib/support-impersonation';
import { db } from '../src/server/connection';
import {
  createCompanyRecord,
  createPolizaTransaction,
  deleteCompanyRecord,
  getAccounts,
  getDiotReport,
  getFiscalWorkpaperReport,
  getTaxParameters,
  initDatabase,
  saveTaxParameters
} from '../src/server/db';
import { getAnnualTaxSummaryRepo, upsertFiscalLossRepo } from '../src/server/repositories/annual-tax.repo';
import { upsertCustomInpcEntrySqlite } from '../src/server/repositories/fixed-assets.repo';
import { setPeriodLock } from '../src/server/repositories/period-locks.repo';
import {
  acceptPendingInvitesRepo,
  ensureDespachoRbacTables,
  inviteWorkspaceMemberRepo
} from '../src/server/repositories/workspace-members.repo';
import { annualTaxRoutes } from '../src/server/routes/annual-tax.routes';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import {
  buildAnnualMonthlyBalancesFromMovements,
  computeAnnualFixedAssetFiscalDeduction,
  computeArt57LossCarryforwards,
  type AnnualJoinedPolizaMovementInput
} from '../src/shared/engine/annual-tax-balances.helper';
import { computeAnnualTaxSummary } from '../src/shared/engine/annual-tax.engine';
import { computeFiscalWorkpaperFromTrialBalance } from '../src/shared/engine/fiscal-trial-balance.engine';
import { computeFixedAssetsCashBasisDeductionCents } from '../src/shared/engine/fiscal-trial-balance.helper';
import { buildSatDypCasillas, formatSatDypWorkpaperText } from '../src/shared/engine/sat-dyp-formatter';
import { buildTaxProvisionMovements } from '../src/shared/engine/tax-provision.engine';
import type {
  AccountWithBalance,
  CfdiDocument,
  Company,
  FixedAssetRecord,
  Poliza,
  TaxParametersRecord
} from '../src/shared/types';
import type { FiscalLossCarryforward } from '../src/shared/types/fiscal-annual.types';

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp_r12_f2',
    name: 'Ronda 12 Fiscal S.A. de C.V.',
    rfc: 'R12260101AA1',
    regimenFiscal: '626',
    codigoPostal: '06700',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2026,
    currentPeriod: 6,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeTb(companyId = 'comp_r12_f2'): AccountWithBalance[] {
  return BASE_COMPANY_ACCOUNTS.map((a) => ({
    ...a,
    id: `acc_${a.code}`,
    companyId,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0
  }));
}

function makeParams(companyId = 'comp_r12_f2', overrides: Partial<TaxParametersRecord> = {}): TaxParametersRecord {
  return {
    companyId,
    ejercicio: 2026,
    periodo: 6,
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
    id: `cfdi_${crypto.randomUUID().slice(0, 8)}`,
    companyId: 'comp_r12_f2',
    uuid: crypto.randomUUID().toUpperCase(),
    fecha: '2026-06-15',
    tipoComprobante: 'I',
    direction: 'EMITIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'R12260101AA1',
    emisorNombre: 'Empresa R12',
    receptorRfc: 'CLI010101AA1',
    receptorNombre: 'Cliente Nacional',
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
    xmlRaw: '<cfdi:Comprobante/>',
    ...overrides
  };
}

describe('Ronda 12 Fase 2 — Fiscal Día 17, Provisión y Declaración Anual', () => {
  const createdCompanyIds: string[] = [];

  beforeAll(() => {
    initDatabase();
    ensureDespachoRbacTables(db);
  });

  afterAll(() => {
    setClientReadOnlyMode(false);
    for (const id of createdCompanyIds) {
      deleteCompanyRecord(id);
    }
  });

  test('Bug 1: Neteo 216-* descuenta liquidación de saldo inicial / pago SAT pero resta NC, y fallback retencionesDesglose es independiente para ISR/IVA', () => {
    const pm = makeCompany({ regimenFiscal: '601' });
    const tb = makeTb(pm.id).map((a) => {
      if (a.code === '216-01-004') {
        // Saldo inicial $5,000 pagado al SAT en el mes ($5,000 cargo) + NC ($500 cargo); nuevas retenciones $4,000
        return { ...a, initialBalanceComputed: 5_000, periodCharges: 5_500, periodCredits: 4_000, finalBalance: 3_500 };
      }
      if (a.code === '216-01-002') {
        // IVA retenido pagado al SAT con póliza EGRESO ($2,000 cargo), nuevas retenciones $0 (pero CFDI tiene IVA ret $1,200)
        return { ...a, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0 };
      }
      return a;
    });
    const periodPolizas: Poliza[] = [
      {
        id: 'p_sat_pay', companyId: pm.id, tipo: 'EGRESO', folio: 1, fecha: '2026-06-17', ejercicio: 2026, periodo: 6,
        concepto: 'Entero retenciones SAT mes anterior', cfdiUuid: null, origin: 'MANUAL', totalCargos: 5_000, totalAbonos: 5_000, isBalanced: true, createdAt: '2026-06-17',
        movements: [
          { id: 'm1', polizaId: 'p_sat_pay', accountId: 'acc_216-01-004', accountCode: '216-01-004', accountName: 'ISR Ret', referencia: 'SAT', concepto: 'Pago SAT', cargo: 5_000, abono: 0, cfdiUuid: null },
          { id: 'm2', polizaId: 'p_sat_pay', accountId: 'acc_102-01-001', accountCode: '102-01-001', accountName: 'Bancos', referencia: 'SAT', concepto: 'Pago SAT', cargo: 0, abono: 5_000, cfdiUuid: null }
        ]
      },
      {
        id: 'p_nc_rev', companyId: pm.id, tipo: 'DIARIO', folio: 2, fecha: '2026-06-20', ejercicio: 2026, periodo: 6,
        concepto: 'Nota de crédito proveedor', cfdiUuid: null, origin: 'MANUAL', totalCargos: 500, totalAbonos: 500, isBalanced: true, createdAt: '2026-06-20',
        movements: [
          { id: 'm3', polizaId: 'p_nc_rev', accountId: 'acc_216-01-004', accountCode: '216-01-004', accountName: 'ISR Ret', referencia: 'NC-1', concepto: 'Cancelación parcial NC', cargo: 500, abono: 0, cfdiUuid: null },
          { id: 'm4', polizaId: 'p_nc_rev', accountId: 'acc_601-01-001', accountCode: '601-01-001', accountName: 'Gastos', referencia: 'NC-1', concepto: 'NC', cargo: 0, abono: 500, cfdiUuid: null }
        ]
      }
    ];
    // PM 626 para activar cash flow CFDI fallback de IVA retenido mientras 216-01-004 sí tiene saldo ISR en balanza
    const pmResico = makeCompany({ regimenFiscal: '626' });
    const wp = computeFiscalWorkpaperFromTrialBalance({
      company: pmResico,
      ejercicio: 2026,
      periodo: 6,
      parameters: makeParams(pmResico.id),
      trialBalance: tb,
      cfdis: [
        makeCfdi({
          direction: 'RECIBIDO',
          emisorRfc: 'PRO010101AA1',
          receptorRfc: pmResico.rfc,
          subtotal: 10_000,
          ivaTrasladado: 1_600,
          isrRetenido: 0,
          ivaRetenido: 1_066.67,
          total: 10_533.33,
          polizaId: null
        })
      ],
      periodPolizas
    });
    expect(wp.resumenLineaCapturaSat.retencionesIsrPorEnterar).toBe(3_500);
    expect(wp.resumenLineaCapturaSat.retencionesIvaPorEnterar).toBe(1_066.67);
    expect(wp.retencionesDesglose?.some((r) => r.tipo === 'ISR' && r.amount === 3_500)).toBe(true);
    expect(wp.retencionesDesglose?.some((r) => r.tipo === 'IVA' && r.amount === 1_066.67)).toBe(true);
  });

  test('Bug 2: PM RESICO 626 no activa fallback 601-01-006 cuando fixedAssets.length > 0 (evita doble deducción G03)', () => {
    const pmResico = makeCompany({ regimenFiscal: '626' });
    const tb = makeTb(pmResico.id).map((a) =>
      a.code === '601-01-006' ? { ...a, periodCharges: 2_500, finalBalance: 15_000 } : a
    );
    const cfdis = [
      makeCfdi({ uuid: 'ING-1', subtotal: 100_000, ivaTrasladado: 16_000, total: 116_000 }),
      makeCfdi({
        uuid: 'AF-G03-DUP',
        direction: 'RECIBIDO',
        emisorRfc: 'PRO010101AA1',
        receptorRfc: pmResico.rfc,
        usoCfdi: 'G03',
        subtotal: 20_000,
        ivaTrasladado: 3_200,
        total: 23_200
      })
    ];
    const fixedAssets: FixedAssetRecord[] = [
      {
        id: 'fa_g03', companyId: pmResico.id, codigo: 'AF-G03', nombre: 'Laptop G03', categoria: 'COMPUTO_30',
        fechaAdquisicion: '2026-01-10', cfdiUuid: 'AF-G03-DUP', montoOriginalInversion: 20_000, tasaAnualPct: 30,
        mesesDepreciadosPrevios: 0, inpcAdquisicion: 143.588, inpcMedioPeriodo: 143.588,
        cuentaActivoCode: '156-01-001', cuentaDepAcumCode: '171-01-005', cuentaGastoDepCode: '601-01-006',
        estatus: 'ACTIVO', createdAt: '2026-01-10'
      }
    ];
    const wpWithFa = computeFiscalWorkpaperFromTrialBalance({
      company: pmResico, ejercicio: 2026, periodo: 6, parameters: makeParams(pmResico.id),
      trialBalance: tb, cfdis, fixedAssets
    });
    expect(wpWithFa.isrProvisional.deduccionesAutorizadasPeriodo).toBe(20_000);
    expect(wpWithFa.isrProvisional.deduccionesAcumuladasEjercicio).toBe(20_000);

    const wpNoFa = computeFiscalWorkpaperFromTrialBalance({
      company: pmResico, ejercicio: 2026, periodo: 6, parameters: makeParams(pmResico.id),
      trialBalance: tb, cfdis, fixedAssets: []
    });
    expect(wpNoFa.isrProvisional.deduccionesAutorizadasPeriodo).toBe(22_500);
    expect(wpNoFa.isrProvisional.deduccionesAcumuladasEjercicio).toBe(35_000);
  });

  test('Bug 3 & Bug 4: Anual Cloud proyecta deductible_pct/is_foreign_no_cfdi/xml_raw N, pasa thirdParties y solo activa cashOverride con hasCfdiCashActivity', () => {
    const cloudSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/lib/supabase/supabase-annual-inputs.ts'),
      'utf8'
    );
    expect(cloudSource).toContain('deductible_pct');
    expect(cloudSource).toContain('is_foreign_no_cfdi');
    expect(cloudSource).toContain('hydrateCfdiXml(sb, company.id, rawCfdiRows)');
    const hydration = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/supabase/supabase-cfdi-xml.ts'), 'utf8');
    expect(hydration).toContain("tipo_comprobante === 'N'");
    expect(hydration).toContain("tipo_comprobante === 'P'");
    expect(cloudSource).toContain('thirdParties');

    // Bug 4: PM RESICO con CFDIs PPD sin cobrar (hasCfdiCashActivity === false) NO debe sobrescribir balanza con 0
    const pmResico = makeCompany({ regimenFiscal: '626' });
    const tb = makeTb(pmResico.id).map((a) => {
      if (a.code === '401-01-001') return { ...a, finalBalance: 150_000 };
      if (a.code === '601-01-001') return { ...a, finalBalance: 50_000 };
      return a;
    });
    const unpaidPpdOnly = [makeCfdi({ metodoPago: 'PPD', subtotal: 90_000, total: 104_400 })];
    const annual = computeAnnualTaxSummary({
      company: pmResico,
      ejercicio: 2026,
      trialBalance: tb,
      monthlyBalancesByPeriod: [],
      fixedAssetsFiscalDeduction: 0,
      paymentsProvisioned: 0,
      inputs: {},
      cfdis: unpaidPpdOnly
    });
    expect(annual.determination.ingresosNominales).toBe(150_000);
    expect(annual.reconciliation.utilidadFiscal).toBe(100_000);

    // Bug 3 + Bug 12: thirdParties deductiblePct=0 aplicado en RESICO PM y nuevoCoeficienteUtilidad=0 en PM_RESICO
    const paidWithTp = [
      makeCfdi({ direction: 'EMITIDO', metodoPago: 'PUE', subtotal: 100_000, ivaTrasladado: 16_000, total: 116_000 }),
      makeCfdi({ direction: 'RECIBIDO', emisorRfc: 'NODED0101AA1', receptorRfc: pmResico.rfc, metodoPago: 'PUE', subtotal: 30_000, ivaTrasladado: 4_800, total: 34_800 })
    ];
    const annualWithTp = computeAnnualTaxSummary({
      company: pmResico,
      ejercicio: 2026,
      trialBalance: tb,
      monthlyBalancesByPeriod: [],
      fixedAssetsFiscalDeduction: 0,
      paymentsProvisioned: 0,
      inputs: {},
      cfdis: paidWithTp,
      thirdParties: [
        {
          id: 'tp_nd', companyId: pmResico.id, rfc: 'NODED0101AA1', nombre: 'Proveedor No Ded',
          rol: 'PROVEEDOR', cuentaOperacionCode: '601-01-001', cuentaContrapartidaCode: '201-01-001',
          tipoTerceroDiot: '04', tipoOperacionDiot: '85', tasaIvaDefault: 16, estatus69B: 'LIMPIO',
          deductiblePct: 0, updatedAt: '2026-01-01'
        }
      ]
    });
    expect(annualWithTp.reconciliation.utilidadFiscal).toBe(100_000);
    expect(annualWithTp.determination.nuevoCoeficienteUtilidad).toBe(0);
  });

  test('Bug 5 & Bug 6 & Bug 11a: arrastre dinámico tax_parameters, 113-02-001 resta NC (sin ISR-M*) y DIOT recibe periodPolizas en SQLite', () => {
    const comp = createCompanyRecord({
      name: 'Bug5y6 S.A.',
      rfc: 'B56260101AA1',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 2
    });
    createdCompanyIds.push(comp.id);
    const accs = getAccounts(comp.id);
    const acc102 = accs.find((a) => a.code === '102-01-001')!;
    const acc401 = accs.find((a) => a.code === '401-01-001')!;
    const acc113Isr = accs.find((a) => a.code === '113-02-001')!;
    const acc110Sub = accs.find((a) => a.code === '110-01-001')!;
    const acc208 = accs.find((a) => a.code === '208-01-001')!;
    const acc213 = accs.find((a) => a.code === '213-01-001')!;
    const acc105 = accs.find((a) => a.code === '105-01-001')!;

    saveTaxParameters(comp.id, 2026, { periodo: 1, coeficienteUtilidad: 0.2, tipoCambioDofCierre: 19.5 });
    // P1 venta $100,000 -> utilidad 20,000 -> ISR 6,000
    createPolizaTransaction({
      companyId: comp.id, tipo: 'INGRESO', fecha: '2026-01-15', ejercicio: 2026, periodo: 1,
      concepto: 'Venta Enero', cfdiUuid: null, origin: 'MANUAL',
      movements: [
        { accountId: acc102.id, cargo: 100_000, abono: 0, referencia: 'V1', concepto: 'Venta' },
        { accountId: acc401.id, cargo: 0, abono: 100_000, referencia: 'V1', concepto: 'Venta' }
      ]
    });
    const p2Before = getTaxParameters(comp.id, 2026, 2);
    expect(p2Before.pagosProvisionalesAnteriores).toBe(6_000);

    // Usuario guarda solo TC DOF en P2 enviando el arrastre automático (6,000) -> NO debe congelarlo
    saveTaxParameters(comp.id, 2026, {
      periodo: 2, coeficienteUtilidad: 0.2, pagosProvisionalesAnteriores: 6_000, tipoCambioDofCierre: 20.1
    });
    // Se agrega venta adicional en P1 ($50,000 -> ISR P1 sube a 9,000)
    createPolizaTransaction({
      companyId: comp.id, tipo: 'INGRESO', fecha: '2026-01-25', ejercicio: 2026, periodo: 1,
      concepto: 'Venta Enero 2', cfdiUuid: null, origin: 'MANUAL',
      movements: [
        { accountId: acc102.id, cargo: 50_000, abono: 0, referencia: 'V2', concepto: 'Venta 2' },
        { accountId: acc401.id, cargo: 0, abono: 50_000, referencia: 'V2', concepto: 'Venta 2' }
      ]
    });
    const p2After = getTaxParameters(comp.id, 2026, 2);
    expect(p2After.pagosProvisionalesAnteriores).toBe(9_000);
    expect(p2After.tipoCambioDofCierre).toBe(20.1);

    // Bug 6: 113-02-001 cargo $2,000 + cargo subsidio $500 (excluido) + abono NC $400 (restado) + abono provisión ISR-M1 $300 (NO restado) -> YTD neto = 1,600
    createPolizaTransaction({
      companyId: comp.id, tipo: 'DIARIO', fecha: '2026-01-20', ejercicio: 2026, periodo: 1,
      concepto: 'Retenciones ISR clientes', cfdiUuid: null, origin: 'MANUAL',
      movements: [
        { accountId: acc113Isr.id, cargo: 2_000, abono: 0, referencia: 'RET-1', concepto: 'ISR retenido por cliente' },
        { accountId: acc113Isr.id, cargo: 500, abono: 0, referencia: 'SUB-1', concepto: 'Subsidio al empleo aplicado' },
        { accountId: acc105.id, cargo: 0, abono: 2_500, referencia: 'RET-1', concepto: 'Contrapartida' }
      ]
    });
    createPolizaTransaction({
      companyId: comp.id, tipo: 'DIARIO', fecha: '2026-01-22', ejercicio: 2026, periodo: 1,
      concepto: 'Nota crédito emitida + provisión M1', cfdiUuid: null, origin: 'MANUAL',
      movements: [
        { accountId: acc113Isr.id, cargo: 0, abono: 400, referencia: 'NC-1', concepto: 'Nota de crédito emitida' },
        { accountId: acc113Isr.id, cargo: 0, abono: 300, referencia: 'ISR-M1', concepto: 'Acreditamiento de ISR Retenido por Clientes' },
        { accountId: acc105.id, cargo: 700, abono: 0, referencia: 'NC-1', concepto: 'Ajuste' }
      ]
    });
    const wpFeb = getFiscalWorkpaperReport(comp.id, 2026, 2);
    expect(wpFeb.isrProvisional.isrRetenidoPeriodo).toBe(1_600);
    const annualComp = getAnnualTaxSummaryRepo(comp.id, 2026);
    expect(annualComp.determination.isrRetenidoAcreditable).toBe(1_600);
    expect(acc110Sub).toBeDefined();

    // Bug 11a: getDiotReport pasa periodPolizas y reconstruye 208 tras provisión IVA-M2
    createPolizaTransaction({
      companyId: comp.id, tipo: 'INGRESO', fecha: '2026-02-10', ejercicio: 2026, periodo: 2,
      concepto: 'Venta Feb con IVA', cfdiUuid: null, origin: 'MANUAL',
      movements: [
        { accountId: acc102.id, cargo: 11_600, abono: 0, referencia: 'V-FEB', concepto: 'Cobro' },
        { accountId: acc401.id, cargo: 0, abono: 10_000, referencia: 'V-FEB', concepto: 'Venta' },
        { accountId: acc208.id, cargo: 0, abono: 1_600, referencia: 'V-FEB', concepto: 'IVA trasladado' }
      ]
    });
    createPolizaTransaction({
      companyId: comp.id, tipo: 'DIARIO', fecha: '2026-02-28', ejercicio: 2026, periodo: 2,
      concepto: 'Provisión IVA Feb', cfdiUuid: null, origin: 'MANUAL',
      movements: [
        { accountId: acc208.id, cargo: 1_600, abono: 0, referencia: 'IVA-M2', concepto: 'Cancelación 208' },
        { accountId: acc213.id, cargo: 0, abono: 1_600, referencia: 'IVA-M2', concepto: 'IVA por pagar' }
      ]
    });
    const diotFeb = getDiotReport(comp.id, 2026, 2);
    expect(diotFeb.totals.ivaTrasladadoCobrado).toBe(1_600);

    // Verifica invalidación de queries en useAjustesFiscalParams.ts
    const ajustesSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/views/ajustes/useAjustesFiscalParams.ts'), 'utf8');
    expect(ajustesSrc).toContain("['fiscal-workpaper', activeCompanyId, currentYear]");
    expect(ajustesSrc).toContain("['annual-tax', activeCompanyId, currentYear]");
  });

  test('Bug 7 & Bug 12: Provisión absorbe saldo huérfano 113-02-001, exige 113-01-001 suficiente, redondea uncoveredIvaCents y valida >=2 movimientos', () => {
    const pm = makeCompany({ regimenFiscal: '601' });
    const tb = makeTb(pm.id).map((a) => {
      if (a.code === '113-02-001') return { ...a, initialBalanceComputed: 1_000, periodCharges: 0, periodCredits: 0, finalBalance: 1_000 };
      if (a.code === '118-01-001') return { ...a, finalBalance: 3_000 };
      if (a.code === '113-01-001') return { ...a, finalBalance: 100 };
      return a;
    });
    const wpOrphan = computeFiscalWorkpaperFromTrialBalance({
      company: pm, ejercicio: 2026, periodo: 3, parameters: makeParams(pm.id),
      trialBalance: tb, cfdis: [], ytdIsrRetenidoCharges: 1_000
    });
    const wpWithIsr = {
      ...wpOrphan,
      isrProvisional: {
        ...wpOrphan.isrProvisional,
        isrCausado: 3_000,
        pagosProvisionalesPrevios: 0,
        isrRetenidoPeriodo: 1_000,
        isrRetenidoMesActual: 0,
        isrNetoAPagar: 2_000
      }
    };
    const movsOrphan = buildTaxProvisionMovements(wpWithIsr, tb, 3, 2026);
    expect(movsOrphan.find((m) => m.accountCode === '113-02-001')?.abono).toBe(1_000);
    expect(movsOrphan.find((m) => m.accountCode === '213-01-002')?.abono).toBe(2_000);

    // 113-01-001 insuficiente lanza error explícito
    expect(() =>
      buildTaxProvisionMovements(
        {
          ...wpOrphan,
          isrProvisional: { ...wpOrphan.isrProvisional, isrCausado: 0, isrNetoAPagar: 0, isrRetenidoPeriodo: 0 },
          ivaDefinitivo: {
            ...wpOrphan.ivaDefinitivo,
            ivaTrasladadoCobrado: 2_000,
            ivaAcreditablePagado: 1_000,
            saldoFavorIvaAcreditable: 500,
            ivaNetoAPagar: 500
          }
        },
        tb, 3, 2026
      )
    ).toThrow(/insuficiente/i);

    // uncoveredIvaCents en else (ivaCobrado < ivaPagado pero 118 insuficiente) aplica roundArt20Cff
    const movsUncovered = buildTaxProvisionMovements(
      {
        ...wpOrphan,
        isrProvisional: { ...wpOrphan.isrProvisional, isrCausado: 0, isrNetoAPagar: 0, isrRetenidoPeriodo: 0 },
        ivaDefinitivo: {
          ...wpOrphan.ivaDefinitivo,
          ivaTrasladadoCobrado: 5_000.40,
          ivaAcreditablePagado: 6_000,
          ivaRetenidoAcreditable: 0,
          saldoFavorIvaAcreditable: 0
        }
      },
      tb, 3, 2026, { capIva118ToBookBalance: true, roundArt20Cff: true }
    );
    expect(movsUncovered.find((m) => m.accountCode === '213-01-001')?.abono).toBe(2_000);
    expect(movsUncovered.find((m) => m.accountCode === '801-01-002')?.abono).toBe(0.4);

    // Guard >= 2 movimientos cuando 118 tiene saldo 0 y no hay IVA cobrado ni ISR
    const tbZero118 = tb.map((a) => (a.code === '118-01-001' ? { ...a, finalBalance: 0 } : a));
    expect(() =>
      buildTaxProvisionMovements(
        {
          ...wpOrphan,
          isrProvisional: { ...wpOrphan.isrProvisional, isrCausado: 0, isrNetoAPagar: 0, isrRetenidoPeriodo: 0 },
          ivaDefinitivo: { ...wpOrphan.ivaDefinitivo, ivaTrasladadoCobrado: 0, ivaAcreditablePagado: 500 }
        },
        tbZero118, 3, 2026, { capIva118ToBookBalance: true }
      )
    ).toThrow(/movimientos contables suficientes/i);
  });

  test('Bug 8, Bug 9 & Bug 10: TOTALMENTE_DEPRECIADO off-by-one, BAJA Art. 31 + saldo pendiente, custom_inpc_entries, P13 manual/inflación y Art. 57', () => {
    // TOTALMENTE_DEPRECIADO adquirido en 2026-06 con tasa 100% -> empieza en julio (meses 7..12 = 6 meses completos = $6,000)
    const assetTdSameYear: FixedAssetRecord = {
      id: 'fa_td1', companyId: 'c1', codigo: 'TD-1', nombre: 'Eq TD 2026', categoria: 'COMPUTO_30',
      fechaAdquisicion: '2026-06-10', cfdiUuid: null, montoOriginalInversion: 12_000, tasaAnualPct: 100,
      mesesDepreciadosPrevios: 6, inpcAdquisicion: 145.131, inpcMedioPeriodo: 145.131,
      cuentaActivoCode: '156-01-001', cuentaDepAcumCode: '171-01-005', cuentaGastoDepCode: '601-01-006',
      estatus: 'TOTALMENTE_DEPRECIADO', createdAt: '2026-06-10'
    };
    const depTdAnnual = computeAnnualFixedAssetFiscalDeduction([assetTdSameYear], 2026);
    expect(depTdAnnual).toBe(6_039);
    const depTdResico = computeFixedAssetsCashBasisDeductionCents([assetTdSameYear], [], 2026, 12);
    expect(depTdResico.depAcumCents).toBe(6_039_00);
    expect(depTdResico.depPeriodCents).toBe(1_006_50);

    // BAJA en abril 2026 con custom_inpc_entries en febrero (medioMonth de ene-mar = feb) y saldo pendiente actualizado Art. 31
    const assetBaja: FixedAssetRecord = {
      id: 'fa_b2', companyId: 'c1', codigo: 'BJ-1', nombre: 'Equipo Baja Abr', categoria: 'COMPUTO_30',
      fechaAdquisicion: '2025-01-10', cfdiUuid: null, montoOriginalInversion: 120_000, tasaAnualPct: 30,
      mesesDepreciadosPrevios: 14, inpcAdquisicion: 138.343, inpcMedioPeriodo: 140,
      cuentaActivoCode: '156-01-001', cuentaDepAcumCode: '171-01-005', cuentaGastoDepCode: '601-01-006',
      estatus: 'BAJA', fechaBaja: '2026-04-15', precioVenta: 20_000, createdAt: '2025-01-10'
    };
    // RESICO incluye ene-mar (3 meses = 9,000 * factor) antes de fechaBaja 2026-04
    const resicoBaja = computeFixedAssetsCashBasisDeductionCents([assetBaja], [], 2026, 6);
    expect(resicoBaja.depAcumCents).toBeGreaterThan(9_000_00);
    expect(resicoBaja.depPeriodCents).toBe(0);
    // Anual con custom INPC 160.000 en ene 2026 (medioMonth impar de ene-mar = ene, mes 1): 11 meses en 2025 = 33,000; pendiente + 3 meses 2026 = 87,000 * trunc4(160/138.343)
    const depBajaCustom = computeAnnualFixedAssetFiscalDeduction([assetBaja], 2026, [
      { year: 2026, month: 1, inpcValue: 160.0 }
    ]);
    const expectedFactor = Math.floor((160.0 / 138.343) * 10000) / 10000;
    expect(depBajaCustom).toBeCloseTo(87_000 * expectedFactor, 1);

    // Bug 9: P13 MANUAL cierre anual agrupado por poliza_id no oculta ajuste P13 ni contamina monthlyBalancesByPeriod[11]
    const pm = makeCompany({ regimenFiscal: '601' });
    const accs = makeTb(pm.id);
    const id401 = accs.find((a) => a.code === '401-01-001')!.id;
    const id601 = accs.find((a) => a.code === '601-01-001')!.id;
    const id305 = accs.find((a) => a.code === '305-01-001')!.id;
    const id102 = accs.find((a) => a.code === '102-01-001')!.id;
    const id201 = accs.find((a) => a.code === '201-01-001')!.id;
    const movsP13: AnnualJoinedPolizaMovementInput[] = [
      { poliza_id: 'p_jun', account_id: id102, cargo: 200_000, abono: 0, polizas: { company_id: pm.id, ejercicio: 2026, periodo: 6, origin: 'MANUAL' } },
      { poliza_id: 'p_jun', account_id: id401, cargo: 0, abono: 200_000, polizas: { company_id: pm.id, ejercicio: 2026, periodo: 6, origin: 'MANUAL' } },
      // Ajuste legítimo P13 sobre 601 y 201 (debe entrar a trialBalance, NO a monthlyBalancesByPeriod[11])
      { poliza_id: 'p_adj13', account_id: id601, cargo: 15_000, abono: 0, polizas: { company_id: pm.id, ejercicio: 2026, periodo: 13, origin: 'MANUAL' } },
      { poliza_id: 'p_adj13', account_id: id201, cargo: 0, abono: 15_000, polizas: { company_id: pm.id, ejercicio: 2026, periodo: 13, origin: 'MANUAL' } },
      // Cierre manual P13 (salda 401/601 contra 305) -> debe excluirse sin descartar p_adj13
      { poliza_id: 'p_close_manual', account_id: id401, cargo: 200_000, abono: 0, polizas: { company_id: pm.id, ejercicio: 2026, periodo: 13, origin: 'MANUAL' } },
      { poliza_id: 'p_close_manual', account_id: id601, cargo: 0, abono: 15_000, polizas: { company_id: pm.id, ejercicio: 2026, periodo: 13, origin: 'MANUAL' } },
      { poliza_id: 'p_close_manual', account_id: id305, cargo: 0, abono: 185_000, polizas: { company_id: pm.id, ejercicio: 2026, periodo: 13, origin: 'MANUAL' } }
    ];
    const { trialBalance: tbP13, monthlyBalancesByPeriod: mbP13 } = buildAnnualMonthlyBalancesFromMovements(accs, movsP13, 2026);
    expect(tbP13.find((a) => a.code === '401-01-001')?.finalBalance).toBe(200_000);
    expect(tbP13.find((a) => a.code === '601-01-001')?.finalBalance).toBe(15_000);
    expect(tbP13.find((a) => a.code === '201-01-001')?.finalBalance).toBe(135_000);
    expect(mbP13[11]!.accounts.find((a) => a.code === '201-01-001')?.finalBalance).toBe(120_000);

    // Bug 10: Art. 57 cuando inpcJunActual < inpcLastApplied usa factor = 1 sin caer al else
    const lossDeflation: FiscalLossCarryforward[] = [
      { id: 'l_def', companyId: pm.id, lossYear: 2023, originalAmount: 50_000, appliedAmount: 10_000, remainingAmount: 40_000, inpcLastApplied: 150.0 }
    ];
    const art57Def = computeArt57LossCarryforwards(lossDeflation, 2026, 100_000_00);
    expect(art57Def.actualizadasCents).toBe(40_000_00);

    // Bug 8 custom_inpc_entries en SQLite getAnnualTaxSummaryRepo
    const compInpc = createCompanyRecord({
      name: 'Inpc Anual S.A.', rfc: 'IAN260101AA1', regimenFiscal: '601', codigoPostal: '06700', currentYear: 2026, currentPeriod: 12
    });
    createdCompanyIds.push(compInpc.id);
    upsertCustomInpcEntrySqlite({ companyId: compInpc.id, year: 2026, month: 12, inpcValue: 155.555 });
    const summaryInpc = getAnnualTaxSummaryRepo(compInpc.id, 2026);
    expect(summaryInpc.inputs.inpcCierreActual).toBe(155.555);
  });

  test('Bug 10b & Bug 11b: POST /annual-tax/losses aplica appliedAmount, exige CONTADOR + periodo abierto, y annualTaxClient bloquea readOnly', async () => {
    const suffix = crypto.randomUUID().slice(0, 6);
    const ownerId = `usr_own_${suffix}`;
    const auxId = `usr_aux_${suffix}`;
    const auxEmail = `aux_${suffix}@r12.mx`;
    const wsId = `ws_${ownerId.slice(0, 8)}`;

    const comp = createCompanyRecord({
      name: `RBAC Annual ${suffix}`, rfc: 'RBA260101AA1', regimenFiscal: '601', codigoPostal: '06700',
      currentYear: 2026, currentPeriod: 12, userId: ownerId
    });
    createdCompanyIds.push(comp.id);
    inviteWorkspaceMemberRepo({ workspaceId: wsId, invitedBy: ownerId, email: auxEmail, role: 'AUXILIAR', companyIds: [comp.id] });
    acceptPendingInvitesRepo(auxId, auxEmail);

    const app = new Hono();
    app.route('/api', annualTaxRoutes);

    // AUXILIAR bloqueado (403) en POST y DELETE /losses
    const resAux = await app.request(`/api/companies/${comp.id}/annual-tax/losses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': auxId },
      body: JSON.stringify({ lossYear: 2024, originalAmount: 50_000, appliedAmount: 10_000 })
    });
    expect(resAux.status).toBe(403);

    // OWNER/CONTADOR crea pérdida sin enviar remainingAmount -> 50,000 - 10,000 = 40,000
    const resOwn = await app.request(`/api/companies/${comp.id}/annual-tax/losses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-User-Id': ownerId },
      body: JSON.stringify({ lossYear: 2024, originalAmount: 50_000, appliedAmount: 10_000 })
    });
    expect(resOwn.status).toBe(200);
    const rows = (await resOwn.json()) as FiscalLossCarryforward[];
    expect(rows[0]?.remainingAmount).toBe(40_000);

    // Periodo cerrado bloquea upsertFiscalLossRepo / DELETE
    setPeriodLock(comp.id, 2026, 12, true);
    expect(() =>
      upsertFiscalLossRepo(comp.id, { lossYear: 2024, originalAmount: 50_000, appliedAmount: 20_000, remainingAmount: 30_000 }, ownerId, 2026)
    ).toThrow(/cerrado|bloqueado/i);

    const resDelLocked = await app.request(`/api/companies/${comp.id}/annual-tax/losses/${rows[0]!.id}?year=2026`, {
      method: 'DELETE',
      headers: { 'X-User-Id': ownerId }
    });
    expect(resDelLocked.status).toBe(409);

    // Client guard bloquea upsertFiscalLoss / deleteFiscalLoss en modo solo lectura
    setClientReadOnlyMode(true);
    expect(() =>
      annualTaxClient.upsertFiscalLoss(comp.id, { lossYear: 2024, originalAmount: 10_000, appliedAmount: 0, remainingAmount: 10_000 })
    ).toThrow(/solo lectura/i);
    expect(() => annualTaxClient.deleteFiscalLoss(comp.id, 'flc_1')).toThrow(/solo lectura/i);
    setClientReadOnlyMode(false);

    // DeclaracionAnualTab y DeclaracionAnualLossesCard bloquean AUXILIAR
    const tabSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/views/reportes/DeclaracionAnualTab.tsx'), 'utf8');
    const cardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/views/reportes/DeclaracionAnualLossesCard.tsx'), 'utf8');
    expect(tabSrc).toContain("effectiveCompanyRole === 'AUXILIAR'");
    expect(cardSrc).toContain('annualTaxClient.');
    expect(cardSrc).toContain("effectiveCompanyRole === 'AUXILIAR'");
  });

  test('Bug 12a: SAT DyP fallback actosGravadosCobrado16 y orden PTU antes de Utilidad Fiscal', () => {
    const pm = makeCompany({ regimenFiscal: '601' });
    const wp = computeFiscalWorkpaperFromTrialBalance({
      company: pm,
      ejercicio: 2026,
      periodo: 6,
      parameters: makeParams(pm.id, { coeficienteUtilidad: 0.2, ptuPagadaEjercicio: 8_000 }),
      trialBalance: makeTb(pm.id).map((a) => {
        if (a.code === '401-01-001') return { ...a, periodCredits: 100_000, finalBalance: 100_000 };
        if (a.code === '208-01-001') return { ...a, periodCredits: 16_000, finalBalance: 16_000 };
        return a;
      }),
      cfdis: []
    });
    const casillas = buildSatDypCasillas(wp, 2026, 6);
    expect(casillas.find((c) => c.id === 'iva-b16')?.valuePesos).toBe(100_000);
    const idxPtu = casillas.findIndex((c) => c.id === 'isr-ptu');
    const idxUtil = casillas.findIndex((c) => c.id === 'isr-utilidad');
    expect(idxPtu).toBeGreaterThan(-1);
    expect(idxPtu).toBeLessThan(idxUtil);
    const txt = formatSatDypWorkpaperText(wp, 2026, 6);
    expect(txt).toContain('Actos Gravados Cobrados 16%: $100,000');
  });
});
