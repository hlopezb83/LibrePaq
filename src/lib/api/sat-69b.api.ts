import { fetchWithTimeout, getAuthHeaders } from './api-helpers';
import { jsonBody } from './api-request';
import { batch69BRecord, SAT_69B_BATCH_SIZE, type Batch69BInput } from '../../shared/sat-69b';

/** Sube el padrón 69-B al servidor SQLite local (`POST /api/sat/69b-batch`) en lotes de 1,000 RFCs. */
export async function upsert69BBatchToLocalServer(
  records: readonly Batch69BInput[],
  onProgress?: (done: number, total: number) => void
): Promise<{ upsertedCount: number }> {
  let upsertedCount = 0;
  for (let i = 0; i < records.length; i += SAT_69B_BATCH_SIZE) {
    const chunk = records.slice(i, i + SAT_69B_BATCH_SIZE).map(batch69BRecord);
    const res = await fetchWithTimeout('/api/sat/69b-batch', jsonBody('POST', { records: chunk }, getAuthHeaders()));
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; upsertedCount?: number };
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Error ${res.status} guardando padrón 69-B en el servidor local`);
    }
    upsertedCount += data.upsertedCount ?? chunk.length;
    onProgress?.(Math.min(i + SAT_69B_BATCH_SIZE, records.length), records.length);
  }
  return { upsertedCount };
}
