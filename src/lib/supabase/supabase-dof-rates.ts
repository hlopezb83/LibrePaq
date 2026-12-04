import { supabase, isSupabaseConfigured } from '../supabase';
import { parseCalendarDate, getTodayLocalIso } from '../../shared/date-utils';
import { getOfficialDofExchangeRate } from '../../shared/sat-inpc-catalog';

export interface DofRateLookupResult {
  rate: number;
  source: 'DOF_DIARIO' | 'DOF_MENSUAL';
  referenceLabel: string;
  publishedDate?: string;
}

const dofRateCache = new Map<string, DofRateLookupResult>();

/**
 * Calcula la fecha límite inferior (`YYYY-MM-DD`) N días antes de `isoDate`
 * para buscar la publicación DOF del día hábil anterior (Art. 20 CFF).
 */
export function computePreviousWindowStart(isoDate: string, daysBack = 10): string {
  const { year, month, day } = parseCalendarDate(isoDate);
  const dt = new Date(Date.UTC(year, month - 1, day - Math.max(1, daysBack)));
  return dt.toISOString().slice(0, 10);
}

/**
 * Fallback determinista con la tabla oficial mensual de cierres DOF en catálogo.
 */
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

/**
 * Consulta el tipo de cambio USD publicado en el DOF correspondiente al día hábil anterior
 * a `isoDate` (Art. 20 CFF) en `dof_exchange_rates`, con respaldo mensual si aún no hay dato diario.
 */
export async function fetchDofUsdRateForDate(isoDate: string): Promise<DofRateLookupResult> {
  const clean = isoDate.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return resolveDofMonthlyFallback(getTodayLocalIso());
  }

  const cached = dofRateCache.get(clean);
  if (cached) return cached;

  if (supabase && isSupabaseConfigured && typeof supabase.from === 'function') {
    try {
      const windowStart = computePreviousWindowStart(clean, 10);
      const { data, error } = await supabase
        .from('dof_exchange_rates')
        .select('fecha, usd_rate')
        .lt('fecha', clean)
        .gte('fecha', windowStart)
        .order('fecha', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!error && data) {
        const rate = Number((data as { usd_rate?: unknown }).usd_rate);
        const pubDate = String((data as { fecha?: unknown }).fecha || '').slice(0, 10);
        if (Number.isFinite(rate) && rate > 0 && pubDate) {
          const result: DofRateLookupResult = {
            rate: Number(rate.toFixed(4)),
            source: 'DOF_DIARIO',
            referenceLabel: `DOF ${pubDate}`,
            publishedDate: pubDate
          };
          dofRateCache.set(clean, result);
          return result;
        }
      }
    } catch {
      // Silencioso: usar respaldo mensual oficial
    }
  }

  const fallback = resolveDofMonthlyFallback(clean);
  dofRateCache.set(clean, fallback);
  return fallback;
}
