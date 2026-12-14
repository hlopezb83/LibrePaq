import { MESES_SAT } from '../sat-constants';
import type { AccountWithBalance, DashboardSummary } from '../types';
import { classifyPnlBucket } from './financial-reports-helpers';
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
