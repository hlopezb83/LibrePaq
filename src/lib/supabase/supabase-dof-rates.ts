import { supabase, isSupabaseConfigured } from '../supabase';
import { getTodayLocalIso } from '../../shared/date-utils';
import {
  computePreviousWindowStart,
  resolveDofMonthlyFallback,
  type DofRateLookupResult
} from '../dof-rates';

export { computePreviousWindowStart, resolveDofMonthlyFallback, type DofRateLookupResult };

const dofRateCache = new Map<string, DofRateLookupResult>();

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
