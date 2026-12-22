import './setup-test-db';
import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  createAccountRecord,
  createCompanyRecord,
  createPolizaTransaction,
  deleteCompanyRecord,
  getAccounts,
  getFiscalWorkpaperReport,
  initDatabase,
  saveTaxParameters,
  setPeriodLock
} from '../src/server/db';
import { upsertFiscalLossRepo } from '../src/server/repositories/annual-tax.repo';
import { getYtd113IsrCharges, getYtdBank113IsrCharges } from '../src/server/repositories/fiscal-ytd113.repo';
import { mapSupabaseCfdi } from '../src/lib/supabase/supabase-cfdi-mappers';
import {
  fetchYtdBank113IsrCharges,
  mapSupabaseTaxParamRow
} from '../src/lib/supabase/supabase-fiscal-workpaper-helpers';
import { BASE_ACCOUNTS_ACTIVO } from '../src/shared/catalogs/base-accounts-activo.seed';
import { BASE_ACCOUNTS_PASIVO_CAPITAL } from '../src/shared/catalogs/base-accounts-pasivo-capital.seed';
import { BASE_ACCOUNTS_RESULTADOS } from '../src/shared/catalogs/base-accounts-resultados.seed';
import { FISCAL_ACCOUNT_ROLES } from '../src/shared/sat-constants';
import { buildAutoPolizaPlan } from '../src/shared/engine/auto-poliza.engine';
import { computeAnnualInflation } from '../src/shared/engine/annual-tax-inflation.helper';
import { computeCashBasisFiscalSummary } from '../src/shared/engine/cash-basis-fiscal.engine';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import {
  advanceCarryforwardTaxParameters,
  computeFiscalWorkpaper,
  computeFiscalWorkpaperFromTrialBalance
} from '../src/shared/engine/fiscal.engine';
import {
  buildPersistableTaxParams,
  mergeSavedTaxParamsOntoCarryforward
} from '../src/shared/engine/fiscal-params-carryforward.helper';
import { buildSatDypCasillas, formatSatDypWorkpaperText } from '../src/shared/engine/sat-dyp-formatter';
import { DeclaracionAnualConciliationCards } from '../src/views/reportes/DeclaracionAnualWorkpapers';
import type {
  Account,
  AccountWithBalance,
  CfdiDocument,
  Company,
  TaxParametersRecord
} from '../src/shared/types';

function makeSeedAccounts(companyId = 'comp_r27'): AccountWithBalance[] {
  return [...BASE_ACCOUNTS_ACTIVO, ...BASE_ACCOUNTS_PASIVO_CAPITAL, ...BASE_ACCOUNTS_RESULTADOS].map((a) => ({
    ...a,
    id: `${companyId}_${a.code}`,
    companyId,
    initialBalanceComputed: a.initialBalance,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: a.initialBalance
  }));
}

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp_r27',
    name: 'R27 Fiscal SA de CV',
    rfc: 'RFI260101AA1',
    regimenFiscal: '601 - General de Ley Personas Morales',
    codigoPostal: '06600',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2026,
    currentPeriod: 3,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeParams(overrides: Partial<TaxParametersRecord> = {}): TaxParametersRecord {
  return {
    companyId: 'comp_r27',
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

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: `cfdi_${Math.random().toString(36).slice(2, 8)}`,
    companyId: 'comp_r27',
    uuid: crypto.randomUUID().toUpperCase(),
    fecha: '2026-03-15',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'PROV010101AA1',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'RFI260101AA1',
    receptorNombre: 'R27 Fiscal SA de CV',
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
    polizaId: null,
    xmlRaw: '',
    ...overrides
  };
}

describe('Ronda 27 Ola 2 — Blindaje Fiscal SAT 2026 (CR-03..CR-06, AL-09)', () => {
  const createdCompanyIds: string[] = [];

  afterAll(() => {
    for (const id of createdCompanyIds) {
      try { setPeriodLock(id, 2026, 13, false, 'cleanup'); } catch { /* noop */ }
      deleteCompanyRecord(id);
    }
  });

  test('CR-03a: Cuenta 119-01-002 y separación de IVA acreditable vs IVA Retenido Pendiente de Entero en PUE y REP 2.0 recibidos', () => {
    expect(BASE_ACCOUNTS_ACTIVO.some((a) => a.code === '119-01-002' && a.satGroupCode === '119.01')).toBe(true);
    expect(FISCAL_ACCOUNT_ROLES.IVA_RETENIDO_PENDIENTE_ENTERO.code).toBe('119-01-002');
    const accounts: Account[] = makeSeedAccounts();

    const pueRec = makeCfdi({
      direction: 'RECIBIDO',
      metodoPago: 'PUE',
      subtotal: 10_000,
      ivaTrasladado: 1_600,
      isrRetenido: 1_000,
      ivaRetenido: 1_066.67,
      total: 9_533.33
    });
    const planPue = buildAutoPolizaPlan(pueRec, accounts);
    expect(planPue.isBalanced).toBe(true);
    expect(planPue.movements.find((m) => m.accountCode === '118-01-001')?.cargo).toBe(533.33);
    expect(planPue.movements.find((m) => m.accountCode === '119-01-002')?.cargo).toBe(1066.67);

    const repRec = makeCfdi({
      tipoComprobante: 'P',
      direction: 'RECIBIDO',
      metodoPago: 'PUE',
      subtotal: 0,
      ivaTrasladado: 1_600,
      isrRetenido: 1_000,
      ivaRetenido: 1_066.67,
      total: 9_533.33,
      relatedDocs: [
        {
          idDocumento: 'PPD-REC-1',
          numParcialidad: 1,
          impSaldoAnt: 9_533.33,
          impPagado: 9_533.33,
          impSaldoInsoluto: 0,
          monedaDr: 'MXN',
          equivalenciaDr: 1
        }
      ]
    });
    const planRep = buildAutoPolizaPlan(repRec, accounts);
    expect(planRep.isBalanced).toBe(true);
    expect(planRep.movements.find((m) => m.accountCode === '118-01-001')?.cargo).toBe(533.33);
    expect(planRep.movements.find((m) => m.accountCode === '119-01-002')?.cargo).toBe(1066.67);
  });

  test('CR-03b: Flujo de efectivo y DIOT descuentan IVA retenido del mes M (incl. 16%/8%), y M+1 acredita ivaRetenidoEnteradoMesAnterior en DyP', () => {
    const company = makeCompany({ regimenFiscal: '626', rfc: 'RPF260101AA1' });
    const recMixedRate = makeCfdi({
      id: 'c_ret_mix',
      direction: 'RECIBIDO',
      metodoPago: 'PUE',
      polizaId: 'pol_m3',
      subtotal: 20_000,
      ivaTrasladado: 2_400,
      ivaRetenido: 1_200,
      total: 21_200,
      taxBreakdown: {
        base16: 10_000,
        iva16: 1_600,
        base8: 10_000,
        iva8: 800,
        base0: 0,
        baseExento: 0,
        ieps: 0
      }
    });
    const emVenta = makeCfdi({
      id: 'c_em',
      direction: 'EMITIDO',
      metodoPago: 'PUE',
      polizaId: 'pol_em',
      subtotal: 50_000,
      ivaTrasladado: 8_000,
      total: 58_000
    });

    const cash = computeCashBasisFiscalSummary({
      company,
      ejercicio: 2026,
      periodo: 3,
      cfdis: [emVenta, recMixedRate],
      polizaIdsInPeriod: new Set(['pol_m3', 'pol_em'])
    });
    // 2,400 - 1,200 = 1,200 inmediato; 1,200 retenido por enterar en M+1
    expect(cash.ivaAcreditablePagadoPeriodo).toBe(1_200);
    expect(cash.ivaRetenidoPorPagarPeriodo).toBe(1_200);

    const diot = computeDiotReportData({
      company,
      ejercicio: 2026,
      periodo: 3,
      cfdis: [emVenta, recMixedRate],
      polizaIdsInPeriod: new Set(['pol_m3', 'pol_em']),
      trialBalance: []
    });
    expect(diot.totals.ivaAcreditable16).toBe(1_200);
    expect(diot.totals.ivaAcreditable8).toBe(400);
    expect(diot.totals.ivaRetenido).toBe(1_200);

    const wpM3 = computeFiscalWorkpaper({
      company,
      ejercicio: 2026,
      periodo: 3,
      parameters: makeParams({ periodo: 3 }),
      ingresosPeriodo: 50_000,
      ingresosAcumuladosEjercicio: 50_000,
      deduccionesAutorizadasPeriodo: 20_000,
      ivaTrasladadoCobrado: 8_000,
      ivaAcreditablePagado: cash.ivaAcreditablePagadoPeriodo,
      isrRetenidoPorPagar: 0,
      ivaRetenidoPorPagar: cash.ivaRetenidoPorPagarPeriodo,
      isrRetenidoFavorPeriodo: 0,
      usdCfdis: []
    });
    const carriedM4 = advanceCarryforwardTaxParameters(makeParams({ periodo: 3 }), wpM3, 4);
    expect(carriedM4.ivaRetenidoEnteradoMesAnterior).toBe(0);
    expect(carriedM4.overrideIvaRetenidoEnterado).toBe(false);

    const wpM4 = computeFiscalWorkpaper({
      company,
      ejercicio: 2026,
      periodo: 4,
      parameters: { ...carriedM4, verifiedIva: { 4: { credit: 120000, expense: 0 } } },
      ingresosPeriodo: 10_000,
      ingresosAcumuladosEjercicio: 60_000,
      deduccionesAutorizadasPeriodo: 0,
      ivaTrasladadoCobrado: 1_600,
      ivaAcreditablePagado: 0,
      isrRetenidoPorPagar: 0,
      ivaRetenidoPorPagar: 0,
      isrRetenidoFavorPeriodo: 0,
      usdCfdis: []
    });
    expect(wpM4.ivaDefinitivo.ivaAcreditablePagado).toBe(1_200);
    expect(wpM4.ivaDefinitivo.ivaRetenidoEnteradoMesAnterior).toBe(1_200);
    expect(wpM4.ivaDefinitivo.ivaNetoAPagar).toBe(400);

    const casillas = buildSatDypCasillas(wpM4, 2026, 4);
    expect(casillas.some((c) => c.id === 'iva-acred-ret-ent' && c.valuePesos === 1200)).toBe(true);
    expect(formatSatDypWorkpaperText(wpM4, 2026, 4)).toContain('IVA retenido con aplicación aprobada');

    // Override a $0 y fallback mock sin columnas
    const persistedZero = buildPersistableTaxParams({
      companyId: 'comp_r27',
      ejercicio: 2026,
      targetPeriod: 4,
      input: { ivaRetenidoEnteradoMesAnterior: 0 },
      autoCarried: carriedM4
    });
    expect(persistedZero.overrideIvaRetenidoEnterado).toBe(false);
    expect(mergeSavedTaxParamsOntoCarryforward(carriedM4, persistedZero, 4).ivaRetenidoEnteradoMesAnterior).toBe(0);
    const legacyRow = mapSupabaseTaxParamRow('comp_r27', 2026, 4, { coeficiente_utilidad: 0.2 });
    expect(legacyRow.ivaRetenidoEnteradoMesAnterior).toBe(0);
    expect(legacyRow.overrideIvaRetenidoEnterado).toBe(false);
  });

  test('CR-04: PM Régimen General (601) excluye cuentas 402* de Ingresos Nominales (Art. 14-III LISR)', () => {
    const tb = makeSeedAccounts().map((a) => {
      if (a.code === '401-01-001') return { ...a, periodCredits: 100_000, finalBalance: 100_000 };
      if (a.code === '402-01-001') return { ...a, periodCharges: 20_000, finalBalance: 20_000 };
      return a;
    });
    const wpPm601 = computeFiscalWorkpaperFromTrialBalance({
      company: makeCompany({ regimenFiscal: '601' }),
      ejercicio: 2026,
      periodo: 4,
      parameters: makeParams({ periodo: 4 }),
      trialBalance: tb,
      cfdis: []
    });
    expect(wpPm601.isrProvisional.ingresosPeriodo).toBe(100_000);
    expect(wpPm601.isrProvisional.ingresosAcumuladosEjercicio).toBe(100_000);
  });

  test('CR-05 & CR-06 & AL-06: YTD 113 bancos en M2 tras provisión M1, pérdidas actualizadas por INPC (junio/diciembre) y candado P13', () => {
    initDatabase();
    const comp = createCompanyRecord({
      name: 'R27 SQLite Fiscal SA',
      rfc: 'R27260101AA1',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06600',
      currentYear: 2026,
      currentPeriod: 8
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
    const acc801 = accs.find((a) => a.code === '801-01-001')!;

    saveTaxParameters(comp.id, 2026, { periodo: 1, coeficienteUtilidad: 0.2, tipoCambioDofCierre: 19.5 });
    // M1: retención bancaria $500 + provisión M1 que abona los $500 (saldo final = 0 en M2)
    createPolizaTransaction({
      companyId: comp.id,
      tipo: 'INGRESO',
      fecha: '2026-01-20',
      ejercicio: 2026,
      periodo: 1,
      concepto: 'Intereses bancarios M1',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: acc102.id, cargo: 9_500, abono: 0, referencia: 'INT-1', concepto: 'Neto' },
        { accountId: acc113Bank.id, cargo: 500, abono: 0, referencia: 'INT-1', concepto: 'ISR Banco Art 54' },
        { accountId: acc401.id, cargo: 0, abono: 10_000, referencia: 'INT-1', concepto: 'Interés' }
      ]
    });
    createPolizaTransaction({
      companyId: comp.id,
      tipo: 'DIARIO',
      fecha: '2026-01-31',
      ejercicio: 2026,
      periodo: 1,
      concepto: 'Provisión ISR M1',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: acc801.id, cargo: 500, abono: 0, referencia: 'ISR-M1', concepto: 'Provisión ISR M1' },
        { accountId: acc113Bank.id, cargo: 0, abono: 500, referencia: 'ISR-M1', concepto: 'Acreditamiento ISR retenido bancos' }
      ]
    });

    expect(getYtdBank113IsrCharges(comp.id, 2026, 2)).toBe(500);
    expect(typeof fetchYtdBank113IsrCharges).toBe('function');

    // CR-06: pérdida 2024 de $100,000 (Dic 2024 = 137.949)
    upsertFiscalLossRepo(comp.id, {
      lossYear: 2024,
      originalAmount: 100_000,
      appliedAmount: 0,
      remainingAmount: 100_000,
      inpcFirstUpdateMonth: null,
      inpcLastApplied: null,
      notes: 'Pérdida 2024'
    });
    // Ingreso en M2 para tener utilidad fiscal positiva
    createPolizaTransaction({
      companyId: comp.id,
      tipo: 'INGRESO',
      fecha: '2026-02-15',
      ejercicio: 2026,
      periodo: 2,
      concepto: 'Venta M2',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: acc102.id, cargo: 1_000_000, abono: 0, referencia: 'V-2', concepto: 'Cobro' },
        { accountId: acc401.id, cargo: 0, abono: 1_000_000, referencia: 'V-2', concepto: 'Venta' }
      ]
    });

    const wpM2 = getFiscalWorkpaperReport(comp.id, 2026, 2);
    expect((wpM2.isrProvisional as { isrRetenidoBancos?: number }).isrRetenidoBancos).toBe(500);
    // P2 (<7) -> target INPC Dic 2025 = 143.042 / 137.949 = 1.0369 -> 103,690
    expect(wpM2.parameters.perdidasFiscalesPendientes).toBe(103_690);
    expect(wpM2.isrProvisional.perdidasFiscalesAplicadas).toBe(103_690);

    const wpM8 = getFiscalWorkpaperReport(comp.id, 2026, 8);
    // P8 (>=7) -> target INPC Jun 2026 = 145.131 / 137.949 = 1.0520 -> 105,200
    expect(wpM8.parameters.perdidasFiscalesPendientes).toBe(105_200);

    // Manual override en periodo 8 respeta valor capturado
    saveTaxParameters(comp.id, 2026, { periodo: 8, coeficienteUtilidad: 0.2, perdidasFiscalesPendientes: 50_000 });
    expect(getFiscalWorkpaperReport(comp.id, 2026, 8).parameters.perdidasFiscalesPendientes).toBe(50_000);

    // AL-06: candado en periodo 13 bloquea saveTaxParameters con periodo 0
    setPeriodLock(comp.id, 2026, 13, true, 'Cierre bloqueado');
    expect(() => saveTaxParameters(comp.id, 2026, { periodo: 0, coeficienteUtilidad: 0.25 })).toThrow();
    setPeriodLock(comp.id, 2026, 13, false, 'Reapertura');
  });

  test('AL-09 (a-e): art5 mapper, puente PPD 113-*-003, Nómina Asimilados 216.02, SUA/ISN pagados 211/213, e Inflación 113', () => {
    // AL-09a: mapper Supabase + cash-basis
    const mappedCfdi = mapSupabaseCfdi({
      id: 'c_sup', company_id: 'comp_r27', uuid: 'UUID-ART5', fecha: '2026-03-10',
      tipo_comprobante: 'I', direction: 'RECIBIDO', subtotal: 1000, descuento: 0,
      iva_trasladado: 160, total: 1160, metodo_pago: 'PUE', status_sat: 'VIGENTE',
      art5_iva_classification: 'EXENTO', xml_raw: ''
    });
    expect(mappedCfdi.art5IvaClassification).toBe('EXENTO');
    const cashArt5 = computeCashBasisFiscalSummary({
      company: makeCompany({ regimenFiscal: '626' }),
      ejercicio: 2026, periodo: 3, cfdis: [mappedCfdi]
    });
    expect(cashArt5.art5IvaBreakdown.ivaExentoNoAcreditable).toBe(160);
    expect(cashArt5.ivaAcreditablePagadoPeriodo).toBe(0);

    // AL-09b: 113-01-003 / 113-02-003 PPD emitido + REP emitido + exclusión en balanza
    const accounts = makeSeedAccounts();
    const ppdEm = makeCfdi({
      direction: 'EMITIDO', metodoPago: 'PPD', formaPago: '99',
      subtotal: 10_000, ivaTrasladado: 1_600, isrRetenido: 1_000, ivaRetenido: 1_066.67, total: 9_533.33
    });
    const planPpdEm = buildAutoPolizaPlan(ppdEm, accounts);
    expect(planPpdEm.isBalanced).toBe(true);
    expect(planPpdEm.movements.find((m) => m.accountCode === '113-02-003')?.cargo).toBe(1000);
    expect(planPpdEm.movements.find((m) => m.accountCode === '113-01-003')?.cargo).toBe(1066.67);
    expect(planPpdEm.movements.some((m) => m.accountCode === '113-02-001')).toBe(false);
    expect(planPpdEm.movements.some((m) => m.accountCode === '113-01-002')).toBe(false);

    const repEm = makeCfdi({
      tipoComprobante: 'P', direction: 'EMITIDO', metodoPago: 'PUE',
      subtotal: 0, ivaTrasladado: 1_600, isrRetenido: 1_000, ivaRetenido: 1_066.67, total: 9_533.33,
      relatedDocs: [{ idDocumento: ppdEm.uuid, numParcialidad: 1, impSaldoAnt: 9_533.33, impPagado: 9_533.33, impSaldoInsoluto: 0, monedaDr: 'MXN', equivalenciaDr: 1 }]
    });
    const planRepEm = buildAutoPolizaPlan(repEm, accounts);
    expect(planRepEm.isBalanced).toBe(true);
    expect(planRepEm.movements.find((m) => m.accountCode === '113-02-001')?.cargo).toBe(1000);
    expect(planRepEm.movements.find((m) => m.accountCode === '113-02-003')?.abono).toBe(1000);
    expect(planRepEm.movements.find((m) => m.accountCode === '113-01-002')?.cargo).toBe(1066.67);
    expect(planRepEm.movements.find((m) => m.accountCode === '113-01-003')?.abono).toBe(1066.67);

    // AL-09b exclusión en balanza + SQLite YTD
    const tbPendOnly = accounts.map((a) =>
      a.code === '113-02-003' || a.code === '113-01-003'
        ? { ...a, periodCharges: 1_000, finalBalance: 1_000 }
        : a
    );
    const wpPendOnly = computeFiscalWorkpaperFromTrialBalance({
      company: makeCompany(), ejercicio: 2026, periodo: 3, parameters: makeParams(), trialBalance: tbPendOnly, cfdis: []
    });
    expect(wpPendOnly.isrProvisional.isrRetenidoPeriodo).toBe(0);
    expect(wpPendOnly.ivaDefinitivo.ivaRetenidoAcreditable).toBe(0);

    initDatabase();
    const compBridge = createCompanyRecord({
      name: 'Bridge 113 SA', rfc: 'BRI260101AA1', regimenFiscal: '601', codigoPostal: '06600', currentYear: 2026, currentPeriod: 3
    });
    createdCompanyIds.push(compBridge.id);
    const bAccs = getAccounts(compBridge.id);
    const b105 = bAccs.find((a) => a.code === '105-01-001')!;
    const b401 = bAccs.find((a) => a.code === '401-01-001')!;
    const b113p = bAccs.find((a) => a.code === '113-02-003')!;
    createPolizaTransaction({
      companyId: compBridge.id, tipo: 'DIARIO', fecha: '2026-03-10', ejercicio: 2026, periodo: 3,
      concepto: 'PPD Ret Pendiente', cfdiUuid: null, origin: 'MANUAL',
      movements: [
        { accountId: b105.id, cargo: 900, abono: 0, referencia: 'P1', concepto: 'Cliente' },
        { accountId: b113p.id, cargo: 100, abono: 0, referencia: 'P1', concepto: 'ISR pend cobro' },
        { accountId: b401.id, cargo: 0, abono: 1000, referencia: 'P1', concepto: 'Ingreso' }
      ]
    });
    expect(getYtd113IsrCharges(compBridge.id, 2026, 3)).toBe(0);

    // AL-09c: Nómina Asimilados TipoRegimen="09" -> 216-01-006 y desglose 216.02
    const nomAsimXml =
      `<cfdi:Comprobante TipoDeComprobante="N" SubTotal="20000" Descuento="0" Total="17000">` +
      `<cfdi:Complemento><nomina12:Nomina Version="1.2" FechaPago="2026-03-15" TotalPercepciones="20000" TotalOtrosPagos="0">` +
      `<nomina12:Receptor Curp="CURP1" TipoRegimen="09"/>` +
      `<nomina12:Deducciones TotalImpuestosRetenidos="3000"/>` +
      `</nomina12:Nomina></cfdi:Complemento></cfdi:Comprobante>`;
    const nomAsim = makeCfdi({
      tipoComprobante: 'N', direction: 'EMITIDO', fechaPago: '2026-03-15',
      subtotal: 20_000, descuento: 0, isrRetenido: 3_000, total: 17_000, xmlRaw: nomAsimXml
    });
    const planAsim = buildAutoPolizaPlan(nomAsim, accounts);
    expect(planAsim.movements.find((m) => m.accountCode === '216-01-006')?.abono).toBe(3_000);
    const wpAsim = computeFiscalWorkpaperFromTrialBalance({
      company: makeCompany({ regimenFiscal: '626' }),
      ejercicio: 2026, periodo: 3, parameters: makeParams(), trialBalance: accounts, cfdis: [nomAsim]
    });
    expect(wpAsim.retencionesDesglose?.some((r) => r.satGroupCode === '216.02' && r.amount === 3_000)).toBe(true);

    // AL-09d: RESICO PM / PF 612 deduce 211-01-002 / 213-01-004 pagados y ignora 601-01-007 / 601-01-011 devengados
    const tbSuaIsn = accounts.map((a) => {
      if (a.code === '601-01-007') return { ...a, periodCharges: 12_000, finalBalance: 12_000 };
      if (a.code === '601-01-011') return { ...a, periodCharges: 4_000, finalBalance: 4_000 };
      if (a.code === '211-01-002') return { ...a, periodCharges: 7_500, periodCredits: 12_000, finalBalance: 4_500 };
      if (a.code === '213-01-004') return { ...a, periodCharges: 1_500, periodCredits: 4_000, finalBalance: 2_500 };
      return a;
    });
    const wpSuaIsn = computeFiscalWorkpaperFromTrialBalance({
      company: makeCompany({ regimenFiscal: '626' }),
      ejercicio: 2026, periodo: 3, parameters: makeParams(), trialBalance: tbSuaIsn,
      cfdis: [makeCfdi({ direction: 'EMITIDO', metodoPago: 'PUE', subtotal: 50_000, ivaTrasladado: 8_000, total: 58_000 })]
    });
    expect(wpSuaIsn.isrProvisional.deduccionesAutorizadasPeriodo).toBe(9_000);

    // AL-09e: Inflación excluye 113-01-002, 113-02-* y 113-03-* pero mantiene 113-01-001
    const tbInf = accounts.map((a) => {
      if (a.code === '113-01-001') return { ...a, finalBalance: 10_000 };
      if (a.code === '113-01-002') return { ...a, finalBalance: 25_000 };
      if (a.code === '113-02-001') return { ...a, finalBalance: 30_000 };
      if (a.code === '113-03-001') return { ...a, finalBalance: 5_000 };
      return a;
    });
    const inf = computeAnnualInflation(2025, [], tbInf, 137.949, 143.042);
    // Solo 102-01-001 (1,450,000) + 102-01-002 (420,000) + 105-01-001 (290,000) + 105-01-002 (116,000) + 113-01-001 (10,000) = 2,286,000
    const expectedBaseCredits = 1_450_000 + 420_000 + 290_000 + 116_000 + 10_000;
    expect(inf.promedioCreditos).toBe(expectedBaseCredits);

    // DeclaracionAnualWorkpapers.tsx etiqueta sin 206
    const html = renderToStaticMarkup(
      React.createElement(DeclaracionAnualConciliationCards, {
        ejercicio: 2025,
        determination: {
          regimenClave: '601',
          tipoRegimenAnual: 'PM_GENERAL',
          ingresosNominales: 100_000,
          tasaAplicablePct: 30,
          isrAnualCausado: 15_000,
          pagosProvisionalesEfectuados: 0,
          isrRetenidoAcreditable: 0,
          isrAnualCargoFavor: 15_000,
          isrACargo: 15_000,
          isrAFavor: 0,
          ptuBase: 50_000,
          ptuPorPagar10Pct: 5_000,
          nuevoCoeficienteUtilidad: 0.5,
          factorActualizacionInpc: 1.0369,
          cucaActualizada: 0,
          cucaFinal: 0,
          cufinActualizada: 0,
          ufinDelEjercicio: 0,
          cufinFinal: 0
        },
        reconciliation: {
          utilidadContable: 50_000,
          ingresosFiscalesNoContables: 0,
          deduccionesContablesNoFiscales: 0,
          deduccionesFiscalesNoContables: 0,
          isrContableProvisionado: 0,
          depreciacionContable: 0,
          depreciacionFiscalInversiones: 0,
          noDeduciblesManual: 0,
          ptuPagadaEjercicio: 0,
          utilidadFiscalAntesPtu: 50_000,
          utilidadFiscal: 50_000,
          perdidasFiscalesPendientes: 0,
          perdidasFiscalesActualizadas: 0,
          perdidasFiscalesAplicadas: 0,
          resultadoFiscal: 50_000
        },
        inflation: inf
      })
    );
    expect(html).toContain('Promedio Anual de Deudas (201, 202, 205, 213*, 216, 251–253)');
    expect(html).not.toContain('205, 206');

    const workpapersSrc = readFileSync(join(process.cwd(), 'src/views/reportes/DeclaracionAnualWorkpapers.tsx'), 'utf8');
    expect(workpapersSrc).not.toContain('206');
  });
});
