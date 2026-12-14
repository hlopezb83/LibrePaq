import { decodeRecord, isJsonRecord } from '../shared/json-record';

function periodNumber(value: unknown) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
}

export type ViewedPeriodsMap = Record<string, { year: number; period: number }>;

export function loadStoredViewedPeriods(userScope: string): ViewedPeriodsMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(`librepaq_viewed_periods_${userScope}`);
    if (!raw) return {};
    const parsed = decodeRecord(raw);
    if (!parsed) return {};
    const clean: ViewedPeriodsMap = {};
    for (const [companyId, entry] of Object.entries(parsed)) {
      if (!isJsonRecord(entry) || companyId === '__proto__') continue;
      const y = periodNumber(entry.year);
      const p = periodNumber(entry.period);
      if (Number.isInteger(y) && y >= 2000 && Number.isInteger(p) && p >= 1 && p <= 13) {
        clean[companyId] = { year: y, period: p };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveStoredViewedPeriods(userScope: string, map: ViewedPeriodsMap): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`librepaq_viewed_periods_${userScope}`, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}
