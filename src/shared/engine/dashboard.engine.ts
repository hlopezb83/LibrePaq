import { MESES_SAT } from '../sat-constants';
import type {
  AccountWithBalance,
  CfdiDocument,
  DashboardSummary,
  FiscalWorkpaperResponse,
  Poliza
} from '../types';
import {
  classifyPnlBucket,
  getLeafIds,
  normalizePostCloseP13Accounts
} from './financial-reports-helpers';
import type { ClosingMovementCents } from './financial-reports-rollup';
import { isZeroNetCfdi } from './auto-poliza-helpers';
import { fromCents, toCents } from './invariants-and-math';

/**
 * Calcula la razón de cobertura de efectivo sobre el Pasivo Total (Efectivo / Total Pasivo).
 */
export function computeDashboardCashCoverage(efectivoBancos: number, totalPasivo: number): string {
  return totalPasivo > 0 ? (efectivoBancos / totalPasivo).toFixed(2) : 'S/D';
}

/**
 * Ronda 16 (P1-06): el grupo SAT de la cuenta manda sobre el prefijo del código
 * (catálogos personalizados); el código solo se usa si la cuenta no tiene grupo SAT.
 * group usa notación SAT (208.01, 101).
 */
export function matchesSatGroup(
  acc: Pick<AccountWithBalance, 'code' | 'satGroupCode'>,
  group: string
): boolean {
  const sat = (acc.satGroupCode || '').trim();
  if (/^\d{3}/.test(sat)) return sat.startsWith(group);
  return (acc.code || '').startsWith(group.replace('.', '-'));
}

export function sumGroupBySatPrefix(
  trialBalance: readonly AccountWithBalance[],
  leafIds: ReadonlySet<string>,
  prefix: string,
  expectedNature: 'DEUDORA' | 'ACREEDORA',
  field: 'finalBalance' | 'periodCharges' | 'periodCredits' = 'finalBalance'
): number {
  const matching = trialBalance.filter(
    (a) => leafIds.has(a.id) && matchesSatGroup(a, prefix)
  );
  if (matching.length > 0) {
    return matching.reduce((sum, a) => {
      const val = toCents(a[field]);
      if (field !== 'finalBalance') return sum + val;
      return sum + (a.nature === expectedNature ? 1 : -1) * val;
    }, 0);
  }
  const header = trialBalance.find((a) => a.code === `${prefix}-00-000`);
  if (!header) return 0;
  const val = toCents(header[field]);
  return field === 'finalBalance'
    ? (header.nature === expectedNature ? 1 : -1) * val
    : val;
}

/**
 * Construye los KPIs ejecutivos y listas recientes del Dashboard a partir de la balanza,
 * pólizas y CFDIs, compartiendo las mismas fórmulas entre SQLite local y Supabase Cloud.
 */
export function buildDashboardKpisFromTrialBalance(params: {
  trialBalance: readonly AccountWithBalance[];
  polizas: readonly Poliza[];
  cfdis: readonly CfdiDocument[];
  year: number;
  period: number;
  fiscalWorkpaper?: FiscalWorkpaperResponse | null;
}): {
  kpis: DashboardSummary['kpis'];
  recentPolizas: Poliza[];
  pendingCfdis: CfdiDocument[];
} {
  const { trialBalance, polizas, cfdis, year, period, fiscalWorkpaper } = params;
  const byCode = new Map(trialBalance.map((a) => [a.code, a]));

  let closingMap: Map<string, ClosingMovementCents> | undefined;
  if (period === 13) {
    const tmp = new Map<string, ClosingMovementCents>();
    for (const pol of polizas) {
      if (pol.ejercicio !== year || pol.periodo !== 13) continue;
      if (String((pol as { origin?: string }).origin || '') !== 'CIERRE_ANUAL') continue;
      for (const m of pol.movements) {
        const prev = tmp.get(m.accountId) ?? { cargoCents: 0, abonoCents: 0 };
        prev.cargoCents += toCents(m.cargo);
        prev.abonoCents += toCents(m.abono);
        tmp.set(m.accountId, prev);
      }
    }
    if (tmp.size > 0) closingMap = tmp;
  }

  const erAccounts =
    period === 13
      ? normalizePostCloseP13Accounts(trialBalance, period, closingMap).accounts
      : trialBalance;
  const erByCode = new Map(erAccounts.map((a) => [a.code, a]));
  const erLeafIds = getLeafIds(erAccounts);

  const isP13 = period === 13;
  const readCreditFlow = (acc?: AccountWithBalance): number =>
    acc
      ? isP13
        ? (acc.nature === 'ACREEDORA' ? 1 : -1) * toCents(acc.finalBalance)
        : toCents(acc.periodCredits) - toCents(acc.periodCharges)
      : 0;
  const readDebitFlow = (acc?: AccountWithBalance): number =>
    acc
      ? isP13
        ? (acc.nature === 'DEUDORA' ? 1 : -1) * toCents(acc.finalBalance)
        : toCents(acc.periodCharges) - toCents(acc.periodCredits)
      : 0;

  const pnlLeaves = erAccounts.filter(
    (a) =>
      (a.type === 'INGRESOS' || a.type === 'COSTOS' || a.type === 'GASTOS') &&
      erLeafIds.has(a.id)
  );

  let ingresosCents = 0;
  let egresosCents = 0;
  if (pnlLeaves.length > 0) {
    for (const acc of pnlLeaves) {
      const bucket = classifyPnlBucket(acc);
      if (bucket === 'INGRESOS' || bucket === 'RIF_PRODUCTOS') {
        ingresosCents += readCreditFlow(acc);
      } else {
        egresosCents += readDebitFlow(acc);
      }
    }
  } else {
    const ingresosAcc = erByCode.get('400-00-000');
    const costosAcc = erByCode.get('500-00-000');
    const gastosAcc = erByCode.get('600-00-000');
    const acc800 = erByCode.get('800-00-000');
    const isrCandidate =
      (acc800 && acc800.type !== 'ORDEN' ? acc800 : undefined) ||
      erByCode.get('801-00-000') ||
      erByCode.get('801-01-000');
    const isrAcc = isrCandidate && isrCandidate.type !== 'ORDEN' ? isrCandidate : undefined;
    ingresosCents = readCreditFlow(ingresosAcc) + readCreditFlow(erByCode.get('702-00-000'));
    egresosCents =
      readDebitFlow(costosAcc) +
      readDebitFlow(gastosAcc) +
      readDebitFlow(erByCode.get('701-00-000')) +
      readDebitFlow(isrAcc);
  }

  // Alinear IVA Neto del Mes con Día 17 (flujo del periodo en vez de acumulado YTD 208-118)
  const leafIds = getLeafIds(trialBalance);
  let ivaPorPagarNetoCents: number;
  if (fiscalWorkpaper) {
    ivaPorPagarNetoCents =
      fiscalWorkpaper.ivaDefinitivo.ivaNetoAPagar > 0
        ? toCents(fiscalWorkpaper.ivaDefinitivo.ivaNetoAPagar)
        : -toCents(fiscalWorkpaper.ivaDefinitivo.saldoFavorIvaRemanente);
  } else {
    const ivaCobradoMesCents = sumGroupBySatPrefix(
      trialBalance,
      leafIds,
      '208.01',
      'ACREEDORA',
      'periodCredits'
    ) || toCents(byCode.get('208-00-000')?.periodCredits);
    const ivaPagadoMesCents = sumGroupBySatPrefix(
      trialBalance,
      leafIds,
      '118.01',
      'DEUDORA',
      'periodCharges'
    ) || toCents(byCode.get('118-00-000')?.periodCharges);
    const ivaRetAcredMesCents = sumGroupBySatPrefix(
      trialBalance,
      leafIds,
      '113.01',
      'DEUDORA',
      'periodCharges'
    );
    ivaPorPagarNetoCents = ivaCobradoMesCents - ivaPagadoMesCents - ivaRetAcredMesCents;
  }

  const pasivoCodes = new Set(
    trialBalance.filter((a) => a.type === 'PASIVO').map((a) => a.code)
  );
  const totalPasivoCents = trialBalance
    .filter((a) => a.type === 'PASIVO' && (!a.parentCode || !pasivoCodes.has(a.parentCode)))
    .reduce((sum, a) => sum + (a.nature === 'ACREEDORA' ? 1 : -1) * toCents(a.finalBalance), 0);

  const periodPrefix = `${year}-${String(period).padStart(2, '0')}`;
  const periodCfdis = cfdis.filter((doc) => {
    if (doc.statusSat === 'CANCELADO') return false;
    const effectiveDate =
      (doc.tipoComprobante === 'P' || doc.tipoComprobante === 'N') && doc.fechaPago
        ? doc.fechaPago
        : doc.fecha || '';
    return effectiveDate.startsWith(periodPrefix);
  });
  const pendingCfdis = periodCfdis.filter(
    (doc) =>
      !doc.polizaId &&
      doc.statusSat !== 'CANCELADO' &&
      doc.tipoCambioInvalido !== true &&
      (doc.tipoComprobante as string) !== 'T' &&
      !(doc.tipoComprobante === 'N' && doc.direction === 'RECIBIDO') &&
      !isZeroNetCfdi(doc)
  );

  const cajaCents = sumGroupBySatPrefix(trialBalance, leafIds, '101', 'DEUDORA');
  const bancosCents = sumGroupBySatPrefix(trialBalance, leafIds, '102', 'DEUDORA');
  const invTempCents = sumGroupBySatPrefix(trialBalance, leafIds, '103', 'DEUDORA');
  const cxcCents = sumGroupBySatPrefix(trialBalance, leafIds, '105', 'DEUDORA');
  const cxpCents = sumGroupBySatPrefix(trialBalance, leafIds, '201', 'ACREEDORA');

  return {
    kpis: {
      ingresosPeriodo: fromCents(ingresosCents),
      egresosPeriodo: fromCents(egresosCents),
      utilidadNeta: fromCents(ingresosCents - egresosCents),
      efectivoBancos: fromCents(cajaCents + bancosCents + invTempCents),
      cuentasPorCobrar: fromCents(cxcCents),
      cuentasPorPagar: fromCents(cxpCents),
      totalPasivo: fromCents(totalPasivoCents),
      ivaPorPagarNeto: fromCents(ivaPorPagarNetoCents),
      totalPolizasPeriodo: polizas.length,
      cfdisPendientesContabilizar: pendingCfdis.length,
      cfdisTotalesPeriodo: periodCfdis.length
    },
    recentPolizas: polizas.slice(0, 5),
    pendingCfdis: pendingCfdis.slice(0, 5)
  };
}

export interface DashboardTrendPolizaInput {
  periodo: number;
  poliza_movements?: Array<{
    cargo?: number | null;
    abono?: number | null;
    accounts?: {
      type?: string;
      code?: string | null;
      satGroupCode?: string | null;
      sat_group_code?: string | null;
    } | null;
  }> | null;
}

export function buildMonthlyTrendFromPolizas(
  months: number[],
  tPols: DashboardTrendPolizaInput[]
): DashboardSummary['monthlyTrend'] {
  const mTrendMap = new Map<number, { ingCents: number; egrCents: number }>();
  for (const m of months) mTrendMap.set(m, { ingCents: 0, egrCents: 0 });

  for (const pol of tPols) {
    const entry = mTrendMap.get(pol.periodo);
    if (!entry) continue;
    for (const mov of pol.poliza_movements || []) {
      const accType = mov.accounts?.type;
      if (accType !== 'INGRESOS' && accType !== 'COSTOS' && accType !== 'GASTOS') continue;
      const bucket = classifyPnlBucket({
        type: accType,
        code: mov.accounts?.code || '',
        satGroupCode: mov.accounts?.satGroupCode ?? mov.accounts?.sat_group_code ?? ''
      });
      const cCents = toCents(mov.cargo || 0);
      const aCents = toCents(mov.abono || 0);
      if (bucket === 'INGRESOS' || bucket === 'RIF_PRODUCTOS') {
        entry.ingCents += aCents - cCents;
      } else {
        entry.egrCents += cCents - aCents;
      }
    }
  }

  return months.map((mIdx) => {
    const mesObj = MESES_SAT.find((m) => m.periodo === mIdx);
    const d = mTrendMap.get(mIdx) || { ingCents: 0, egrCents: 0 };
    return {
      periodo: mIdx,
      mesNombre: mesObj?.corto || `M${mIdx}`,
      ingresos: fromCents(d.ingCents),
      egresos: fromCents(d.egrCents),
      utilidad: fromCents(d.ingCents - d.egrCents)
    };
  });
}
