import { fetchWithTimeout, getAuthHeaders } from './api-helpers';

interface Local69BRecord {
  rfc: string;
  nombre: string;
  situacion: string;
  publicacionDof?: string | null | undefined;
}

const LOCAL_69B_BATCH_SIZE = 1000;

/** Sube el padrón 69-B al servidor SQLite local (`POST /api/sat/69b-batch`) en lotes de 1,000 RFCs. */
export async function upsert69BBatchToLocalServer(
  records: readonly Local69BRecord[],
  onProgress?: (done: number, total: number) => void
): Promise<{ upsertedCount: number }> {
  let upsertedCount = 0;
  for (let i = 0; i < records.length; i += LOCAL_69B_BATCH_SIZE) {
    const chunk = records.slice(i, i + LOCAL_69B_BATCH_SIZE).map((r) => ({
      rfc: r.rfc,
      nombre: r.nombre,
      situacion: r.situacion,
      publicacionDof: r.publicacionDof ?? null
    }));
    const res = await fetchWithTimeout('/api/sat/69b-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ records: chunk })
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; upsertedCount?: number };
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Error ${res.status} guardando padrón 69-B en el servidor local`);
    }
    upsertedCount += data.upsertedCount ?? chunk.length;
    onProgress?.(Math.min(i + LOCAL_69B_BATCH_SIZE, records.length), records.length);
  }
  return { upsertedCount };
}
