export type SatAutoSyncFrequency = 'WEEKLY' | 'BIWEEKLY' | 'DAILY';

const MX_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function toMxParts(utcMs: number): { year: number; month: number; day: number; dayOfWeek: number } {
  const mx = new Date(utcMs - MX_OFFSET_MS);
  return {
    year: mx.getUTCFullYear(),
    month: mx.getUTCMonth() + 1,
    day: mx.getUTCDate(),
    dayOfWeek: mx.getUTCDay()
  };
}

function mxDateAt0500ToUtcIso(year: number, month: number, day: number): string {
  // 05:00 America/Mexico_City (UTC-6) = 11:00 UTC
  return new Date(Date.UTC(year, month - 1, day, 11, 0, 0, 0)).toISOString();
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

export function getTodayMexicoIso(nowUtcIso?: string): string {
  const utcMs = nowUtcIso ? new Date(nowUtcIso).getTime() : Date.now();
  const p = toMxParts(utcMs);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function computeNextAutoSyncAt(nowUtcIso: string, frequency: SatAutoSyncFrequency): string {
  const utcMs = new Date(nowUtcIso).getTime();
  const mx = toMxParts(utcMs);

  if (frequency === 'DAILY') {
    return new Date(Date.UTC(mx.year, mx.month - 1, mx.day + 1, 11, 0, 0, 0)).toISOString();
  }

  const nextMonthFirstDay2 = new Date(Date.UTC(mx.year, mx.month, 2, 11, 0, 0, 0)).getTime();

  if (frequency === 'BIWEEKLY') {
    if (mx.day < 2) return mxDateAt0500ToUtcIso(mx.year, mx.month, 2);
    if (mx.day < 16) return mxDateAt0500ToUtcIso(mx.year, mx.month, 16);
    return new Date(nextMonthFirstDay2).toISOString();
  }

  // WEEKLY: próximo lunes 05:00 MX o día 2 del mes siguiente (lo que ocurra primero para asegurar cierre de mes)
  const daysUntilNextMonday = ((8 - mx.dayOfWeek) % 7) || 7;
  const nextMondayMs = Date.UTC(mx.year, mx.month - 1, mx.day + daysUntilNextMonday, 11, 0, 0, 0);
  const candidateDay2ThisMonth = Date.UTC(mx.year, mx.month - 1, 2, 11, 0, 0, 0);
  const earliestMonthEnd = mx.day < 2 ? candidateDay2ThisMonth : nextMonthFirstDay2;
  return new Date(Math.min(nextMondayMs, earliestMonthEnd)).toISOString();
}

export function computeNonOverlappingSatWindow(
  lastEndDate: string | null | undefined,
  todayMxIso: string,
  frequency: SatAutoSyncFrequency
): { startDate: string; endDate: string } | null {
  const endDate = addDaysIso(todayMxIso, -1);
  let startDate: string;

  if (lastEndDate && /^\d{4}-\d{2}-\d{2}$/.test(lastEndDate)) {
    startDate = addDaysIso(lastEndDate, 1);
  } else {
    const lookbackDays = frequency === 'DAILY' ? 0 : frequency === 'BIWEEKLY' ? 14 : 6;
    startDate = addDaysIso(endDate, -lookbackDays);
  }

  if (startDate > endDate) return null;

  const startMs = new Date(`${startDate}T00:00:00Z`).getTime();
  const endMs = new Date(`${endDate}T00:00:00Z`).getTime();
  const diffDays = Math.floor((endMs - startMs) / DAY_MS);
  const cappedEndDate = diffDays > 30 ? addDaysIso(startDate, 30) : endDate;

  return { startDate, endDate: cappedEndDate };
}
