import { readRows, readRowId } from './validated-rows';
import { polizaLinks } from './query-contracts';
import type { PolizasRow } from '../database.types';
import { getRequiredSupabase, supabase } from '../supabase';
import { chunkArray, fetchAllRows } from './supabase-pagination';
export { isDuplicateFolioError, insertPolizaHeaderWithFolioRetry, updatePolizaHeaderWithFolioRetry } from './supabase-poliza-folios';

export async function restorePolizaHeaderRow(
  polizaId: string,
  existingPol: Pick<PolizasRow, 'tipo' | 'folio' | 'concepto' | 'fecha' | 'ejercicio' | 'periodo' | 'cfdi_uuid'>
): Promise<void> {
  if (!supabase) return;
  await supabase
    .from('polizas')
    .update({
      tipo: existingPol.tipo,
      folio: existingPol.folio,
      concepto: existingPol.concepto,
      fecha: existingPol.fecha,
      ejercicio: existingPol.ejercicio,
      periodo: existingPol.periodo,
      cfdi_uuid: existingPol.cfdi_uuid
    })
    .eq('id', polizaId);
}

export async function cleanupDeletedPolizaLinks(
  compId: string,
  polizaId: string
): Promise<string[]> {
  const client = getRequiredSupabase();
  const linkedCfdis = polizaLinks.parse(await fetchAllRows(async (from, to) =>
    client
      .from('cfdi_documents')
      .select('uuid')
      .eq('company_id', compId)
      .eq('poliza_id', polizaId)
      .order('id', { ascending: true })
      .range(from, to)
  ));
  const linkedUuids = Array.from(
    new Set(linkedCfdis.map((c) => c.uuid?.trim().toUpperCase() || '').filter(Boolean))
  );

  const { error: unlinkLinksErr } = await client
    .from('poliza_cfdis')
    .delete()
    .eq('poliza_id', polizaId);
  if (unlinkLinksErr) throw new Error(unlinkLinksErr.message);

  await reconcileRemovedPolizaCfdiLinks(compId, polizaId, linkedUuids);

  const movs = readRows(await fetchAllRows(async (from, to) =>
    client
      .from('poliza_movements')
      .select('id')
      .eq('poliza_id', polizaId)
      .order('id', { ascending: true })
      .range(from, to)
  ));
  return movs.map((m) => readRowId(m.id));
}

/**
 * Reconcilia `cfdi_documents.poliza_id` cuando una póliza desvincula o elimina UUIDs:
 * si otra póliza en `poliza_cfdis` o `polizas` aún referencia el UUID, reasigna
 * `cfdi_documents.poliza_id` a esa póliza remanente en lugar de poner `NULL` a ciegas.
 */
export async function reconcileRemovedPolizaCfdiLinks(
  compId: string,
  polizaId: string,
  removedUuids: ReadonlyArray<string>
): Promise<void> {
  if (!supabase || removedUuids.length === 0) return;

  const remainingByUuid = new Map<string, string>();
  // Da prioridad al primer vínculo explícito. La cabecera sólo resuelve los UUID restantes.
  for (const uuidChunk of chunkArray(removedUuids, 100)) {
    for (const source of ['poliza_cfdis', 'polizas'] as const) {
      const rows = polizaLinks.parse(await fetchAllRows<{ cfdi_uuid: string | null }>(async (from, to) => {
        const db = getRequiredSupabase();
        const query = source === 'poliza_cfdis'
          ? db.from(source).select('cfdi_uuid, poliza_id').eq('company_id', compId).neq('poliza_id', polizaId)
          : db.from(source).select('id, cfdi_uuid').eq('company_id', compId).neq('id', polizaId);
        return query.in('cfdi_uuid', uuidChunk).order('id', { ascending: true }).range(from, to);
      }));
      for (const row of rows) {
        const uuid = row.cfdi_uuid?.trim().toUpperCase();
        const id = (source === 'poliza_cfdis' ? row.poliza_id : row.id)?.trim();
        if (uuid && id && !remainingByUuid.has(uuid)) remainingByUuid.set(uuid, id);
      }
    }
  }

  const uuidsByTarget = new Map<string | null, string[]>();
  for (const raw of removedUuids) {
    const u = raw.trim().toUpperCase();
    if (!u) continue;
    const target = remainingByUuid.get(u) ?? null;
    const list = uuidsByTarget.get(target) ?? [];
    list.push(u);
    uuidsByTarget.set(target, list);
  }

  for (const [targetPolizaId, uuids] of uuidsByTarget.entries()) {
    for (const uuidChunk of chunkArray(uuids, 100)) {
      const { error } = await supabase
        .from('cfdi_documents')
        .update({ poliza_id: targetPolizaId })
        .eq('company_id', compId)
        .eq('poliza_id', polizaId)
        .in('uuid', uuidChunk);
      if (error) throw new Error(error.message);
    }
  }
}
