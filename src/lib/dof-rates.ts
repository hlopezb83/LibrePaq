import { getTodayLocalIso, parseCalendarDate } from '../shared/date-utils';
import { getOfficialDofExchangeRate } from '../shared/sat-inpc-catalog';

export interface DofRateLookupResult {
  rate: number;
  source: 'DOF_DIARIO' | 'DOF_MENSUAL';
  referenceLabel: string;
  publishedDate?: string;
}

/**
 * Calcula la fecha límite inferior (`YYYY-MM-DD`) N días antes de `isoDate`
 * para buscar la publicación DOF del día hábil anterior (Art. 20 CFF).
 */
export function computePreviousWindowStart(isoDate: string, daysBack = 10): string {
  const { year, month, day } = parseCalendarDate(isoDate);
  const dt = new Date(Date.UTC(year, month - 1, day - Math.max(1, daysBack)));
  return dt.toISOString().slice(0, 10);
}

/** Fallback determinista con la tabla oficial mensual de cierres DOF en catálogo. */
export function resolveDofMonthlyFallback(isoDate: string): DofRateLookupResult {
  const clean = /^\d{4}-\d{2}-\d{2}/.test(isoDate.trim()) ? isoDate.trim().slice(0, 10) : getTodayLocalIso();
  const { year, month } = parseCalendarDate(clean);
  const rate = getOfficialDofExchangeRate(year, month);
  const mm = String(month).padStart(2, '0');
  return {
    rate,
    source: 'DOF_MENSUAL',
    referenceLabel: `Ref. DOF P${mm}/${year}`
  };
}
