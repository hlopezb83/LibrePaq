export const MAX_SAT_RETRIES = 6;
const BASE_RETRY_DELAY_MS = 60_000;
const MAX_RETRY_DELAY_MS = 60 * 60_000;

/** Calcula el siguiente estado de reintento con backoff exponencial para solicitudes SAT. */
export function computeSatRetryState(params: {
  currentRetryCount: number;
  lastError: string;
  nowMs?: number;
  maxRetries?: number;
}): {
  retry_count: number;
  next_retry_at: string | null;
  last_error: string;
  exhausted: boolean;
} {
  const nextCount = Math.max(0, Number(params.currentRetryCount) || 0) + 1;
  const limit = params.maxRetries ?? MAX_SAT_RETRIES;
  const exhausted = nextCount >= limit;
  const nowMs = params.nowMs ?? Date.now();
  const delayMs = Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * Math.pow(2, nextCount - 1));
  return {
    retry_count: nextCount,
    next_retry_at: exhausted ? null : new Date(nowMs + delayMs).toISOString(),
    last_error: params.lastError.slice(0, 500),
    exhausted
  };
}

/** Ejecuta fetch hacia endpoints SOAP del SAT con reintentos acotados y jitter ante 5xx/429/red. */
export async function fetchSatWithRetry(
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch = fetch,
  maxAttempts = 3,
  baseDelayMs = 400
): Promise<Response> {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchFn(url, init);
      if (res.ok || (res.status < 500 && res.status !== 429) || attempt === maxAttempts) {
        return res;
      }
    } catch (err) {
      lastErr = err;
      if (attempt === maxAttempts) throw err;
    }
    const jitter = Math.floor(Math.random() * 150);
    const delay = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
    await new Promise((r) => setTimeout(r, delay));
  }
  throw lastErr instanceof Error ? lastErr : new Error('Error de red al consultar SAT.');
}
