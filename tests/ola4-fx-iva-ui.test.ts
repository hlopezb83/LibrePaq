import { describe, expect, test } from 'bun:test';
import { getMomVarianceColorClass } from '../src/views/reportes/deliverables/DeliverableResultadosDoc';
import { buildPreLockChecklistWarnings } from '../src/components/shell/PeriodLockConfirmDialog';
import { buildExchangeFluctuationMovements } from '../src/shared/engine/tax-provision-helpers';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import type { Account, FiscalWorkpaperResponse } from '../src/shared/types';
import { computeManualIvaControlSummary } from '../src/views/polizas/PolizaEditorModal';

function makeSeedAccounts(): Account[] {
  return BASE_COMPANY_ACCOUNTS.map((a, idx) => ({
    ...a,
    id: `acc-${idx}-${a.code}`,
    companyId: 'comp-ola4',
    initialBalance: a.initialBalance ?? 0
  }));
}

function makeWorkpaper(saldoUsd: number, diffMxn: number): FiscalWorkpaperResponse {
  return {
    company: {
      id: 'comp-ola4',
      name: 'Empresa Ola 4 SA de CV',
      rfc: 'EO4260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06600',
      maskFormat: 'XXX-XX-XXX',
      currentYear: 2026,
      currentPeriod: 6,
      createdAt: '2026-01-01T00:00:00Z'
    },
    ejercicio: 2026,
    periodo: 6,
    parameters: {
      companyId: 'comp-ola4',
      ejercicio: 2026,
      coeficienteUtilidad: 0.2,
      perdidasFiscalesPendientes: 0,
      ptuPagadaEjercicio: 0,
      saldoFavorIvaAnterior: 0,
      pagosProvisionalesAnteriores: 0,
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
      ivaAcreditablePagado: 0,
      ivaRetenidoPorPagar: 0,
      saldoFavorIvaAcreditable: 0,
      ivaNetoAPagar: 16_000,
      saldoFavorIvaRemanente: 0
    },
    fluctuacionCambiaria: {
      cfdisUsdCount: 1,
      saldoMonedaExtranjeraUsd: saldoUsd,
      tipoCambioPromedioRegistro: 19,
      tipoCambioDofCierre: 20,
      valuacionLibrosMxn: saldoUsd * 19,
      valuacionCierreDofMxn: saldoUsd * 20,
      diferenciaCambiariaMxn: diffMxn,
      tipoDiferencia: diffMxn > 0 ? 'UTILIDAD_CAMBIARIA' : 'PERDIDA_CAMBIARIA'
    },
    resumenLineaCapturaSat: {
      isrProvisionalAPagar: 6_000,
      ivaDefinitivoAPagar: 16_000,
      retencionesIsrPorEnterar: 0,
      retencionesIvaPorEnterar: 0,
      totalEstimadoDia17: 22_000
    }
  };
}

describe('Ola 4 — FX Monetary Accounts, Manual IVA Control, MoM Variance & Pre-Lock Checklist', () => {
  test('1. buildExchangeFluctuationMovements targets USD / 105-02 / 201-02 accounts and falls back to national accounts', () => {
    const baseAccounts = makeSeedAccounts();
    const usdClient: Account = {
      id: 'acc-105-usd',
      companyId: 'comp-ola4',
      code: '105-02-001',
      name: 'Clientes Extranjeros USD',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      parentCode: '105-00-000',
      level: 3,
      isAffectable: true,
      satGroupCode: '105.02',
      currency: 'USD',
      initialBalance: 0
    };
    const usdSupplier: Account = {
      id: 'acc-201-usd',
      companyId: 'comp-ola4',
      code: '201-02-001',
      name: 'Proveedores Extranjeros USD',
      type: 'PASIVO',
      nature: 'ACREEDORA',
      parentCode: '201-00-000',
      level: 3,
      isAffectable: true,
      satGroupCode: '201.02',
      currency: 'USD',
      initialBalance: 0
    };

    const withUsd = [...baseAccounts, usdClient, usdSupplier];
    const recRes = buildExchangeFluctuationMovements(makeWorkpaper(1_000, 1_000), withUsd);
    expect(recRes.movements.some((m) => m.accountCode === '105-02-001')).toBe(true);

    const payRes = buildExchangeFluctuationMovements(makeWorkpaper(-1_000, -1_000), withUsd);
    expect(payRes.movements.some((m) => m.accountCode === '201-02-001')).toBe(true);

    const nationalOnly = baseAccounts.filter((a) => !a.code.startsWith('105-02') && a.satGroupCode !== '105.02' && a.currency !== 'USD');
    const fallbackRec = buildExchangeFluctuationMovements(makeWorkpaper(1_000, 1_000), nationalOnly);
    expect(fallbackRec.movements.some((m) => m.accountCode.startsWith('105-01'))).toBe(true);
  });

  test('2. computeManualIvaControlSummary computes Base, IVA Acreditable (118), and IVA Trasladado (208)', () => {
    const accounts = [
      { id: 'a-gasto', code: '601-01-003', satGroupCode: '601.48', name: 'Honorarios' },
      { id: 'a-118', code: '118-01-001', satGroupCode: '118.01', name: 'IVA Acreditable Pagado' },
      { id: 'a-208', code: '208-01-001', satGroupCode: '208.01', name: 'IVA Trasladado Cobrado' },
      { id: 'a-401', code: '401-01-001', satGroupCode: '401.01', name: 'Ventas 16%' }
    ];
    const summary = computeManualIvaControlSummary(
      [
        { accountId: 'a-gasto', referencia: 'R1', concepto: 'Gasto', cargo: 10_000, abono: 0 },
        { accountId: 'a-118', referencia: 'R1', concepto: 'IVA', cargo: 1_600, abono: 0 },
        { accountId: 'a-401', referencia: 'R2', concepto: 'Venta', cargo: 0, abono: 5_000 },
        { accountId: 'a-208', referencia: 'R2', concepto: 'IVA', cargo: 0, abono: 800 }
      ],
      accounts
    );
    expect(summary.baseOperacion).toBe(15_000);
    expect(summary.ivaAcreditable).toBe(1_600);
    expect(summary.ivaTrasladado).toBe(800);
  });

  test('3. DeliverableResultadosDoc MoM variance colors cost/expense decreases green and increases red', () => {
    // Income (inverse = false): increase is green, decrease is red
    expect(getMomVarianceColorClass(120, 100, 6, false)).toBe('text-emerald-800');
    expect(getMomVarianceColorClass(80, 100, 6, false)).toBe('text-red-700');
    // Cost/Expense (inverse = true): decrease is green, increase is red
    expect(getMomVarianceColorClass(80, 100, 6, true)).toBe('text-emerald-800');
    expect(getMomVarianceColorClass(120, 100, 6, true)).toBe('text-red-700');
    // Period 13: neutral
    expect(getMomVarianceColorClass(120, 100, 13, true)).toBe('text-slate-600');
  });

  test('4. PeriodLockConfirmDialog pre-lock checklist flags pending CFDIs and unreconciled bank lines', () => {
    expect(buildPreLockChecklistWarnings(0, 0)).toEqual([]);
    const warnings = buildPreLockChecklistWarnings(3, 5);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('3 CFDI(s)');
    expect(warnings[1]).toContain('5 movimiento(s) bancario(s)');
  });
});
