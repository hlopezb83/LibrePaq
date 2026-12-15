import { readRows, readRowId } from './validated-rows';
import { periods } from './query-contracts';
import { supabase } from '../supabase';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import { isCfdiBelongingToCompany, resolveCfdiPaymentDate } from '../../shared/xml-utils';
import type { CfdiDocument, Poliza } from '../../shared/types';
import { assertSupabasePeriodOpen } from './supabase-polizas';
import { chunkArray } from './supabase-pagination';
import { buildParsedCfdiInsertRow, mapSupabaseCfdi } from './supabase-cfdi-mappers';
import { runSupabaseAutoPolizaFromCfdi, type AutoPolizaBatchContext, type AutoPolizaClientOptions } from './supabase-cfdi-poliza';
import { runSupabaseBatchAutoPoliza } from './supabase-cfdi-poliza-batch';
import { resolveCfdiEffectivePeriod, cfdiList } from './supabase-cfdi-list';
export type { GetCfdisOptions } from '../data-client-payloads.types';
export { resolveCfdiEffectivePeriod };
import { cfdiUpload, readCompanyForCfdi } from './supabase-cfdi-upload';

export { mapSupabaseCfdi };

export const supabaseCfdi = {
  ...cfdiList,

  ...cfdiUpload,

  async batchUploadCfdiXmls(companyId: string, xmlList: string[]): Promise<{
    uploaded: CfdiDocument[]; skippedDuplicates: number; skippedLocked: number; rejectedForeign: number; rejectedErrors: string[];
  }> {
    if (!supabase || xmlList.length === 0) return { uploaded: [], skippedDuplicates: 0, skippedLocked: 0, rejectedForeign: 0, rejectedErrors: [] };
    const uploaded: CfdiDocument[] = [];
    let skippedDuplicates = 0;
    let skippedLocked = 0;
    let rejectedForeign = 0;
    const rejectedErrors: string[] = [];

    const { rfc: companyRfc } = await readCompanyForCfdi(companyId, true);

    const parsedItems: { parsed: ReturnType<typeof parseCfdiXmlString>; xmlRaw: string }[] = [];
    for (const xmlRaw of xmlList) {
      try {
        const parsed = parseCfdiXmlString(xmlRaw, { requireStamp: true });
        if (!parsed?.uuid) continue;
        if (!isCfdiBelongingToCompany(parsed, companyRfc)) {
          rejectedForeign += 1;
          rejectedErrors.push(`RFC ajeno (${parsed.emisorRfc} → ${parsed.receptorRfc}) para UUID ${parsed.uuid}`);
          continue;
        }
        parsedItems.push({ parsed, xmlRaw });
      } catch (err) {
        rejectedErrors.push(err instanceof Error ? err.message : String(err));
      }
    }
    if (parsedItems.length === 0) {
      return { uploaded: [], skippedDuplicates: 0, skippedLocked: 0, rejectedForeign, rejectedErrors };
    }

    const uuids = Array.from(new Set(parsedItems.map((p) => p.parsed.uuid)));
    const existingSet = new Set<string>();
    for (const uuidChunk of chunkArray(uuids, 150)) {
      const { data: existingRows, error: exErr } = await supabase
        .from('cfdi_documents').select('uuid').eq('company_id', companyId).in('uuid', uuidChunk);
      if (exErr) throw new Error(exErr.message);
      for (const r of readRows(existingRows || [])) existingSet.add(readRowId(r.uuid));
    }
    const { data: lockRows, error: lockErr } = await supabase
      .from('period_locks').select('ejercicio, periodo').eq('company_id', companyId).eq('is_locked', true);
    if (lockErr) throw new Error(lockErr.message);
    const lockedPeriods = new Set<string>(
      periods.parse(lockRows || []).map((r) => `${Number(r.ejercicio)}-${Number(r.periodo)}`)
    );

    const toInsert = [];

    for (const item of parsedItems) {
      const { parsed, xmlRaw } = item;
      if (existingSet.has(parsed.uuid)) {
        skippedDuplicates += 1;
        continue;
      }
      const effPeriod = resolveCfdiEffectivePeriod(parsed);
      if (effPeriod && lockedPeriods.has(`${effPeriod.ejercicio}-${effPeriod.periodo}`)) {
        skippedLocked += 1;
        continue;
      }
      existingSet.add(parsed.uuid);
      const direction = parsed.emisorRfc.trim().toUpperCase() === companyRfc ? 'EMITIDO' : 'RECIBIDO';
      const id = `cfdi_${crypto.randomUUID().slice(0, 12)}`;
      toInsert.push(buildParsedCfdiInsertRow(id, companyId, parsed, direction, xmlRaw));
    }

    for (const insertChunk of chunkArray(toInsert, 100)) {
      const { data: insertedRows, error } = await supabase
        .from('cfdi_documents')
        .upsert(insertChunk, { onConflict: 'company_id,uuid', ignoreDuplicates: true })
        .select();
      if (error) throw new Error(error.message);
      const rows = insertedRows ?? [];
      if (rows.length < insertChunk.length) {
        skippedDuplicates += insertChunk.length - rows.length;
      }
      if (rows.length > 0) {
        uploaded.push(...rows.map((r) => mapSupabaseCfdi(r)));
      }
    }

    return { uploaded, skippedDuplicates, skippedLocked, rejectedForeign, rejectedErrors };
  },

  async autoPolizaFromCfdi(
    cfdiId: string,
    options?: AutoPolizaClientOptions,
    batchContext?: AutoPolizaBatchContext
  ): Promise<Poliza> {
    return runSupabaseAutoPolizaFromCfdi(cfdiId, options, batchContext);
  },

  async batchAutoPolizaFromCfdis(
    cfdiIds: string[], options?: AutoPolizaClientOptions, onProgress?: (current: number, total: number) => void
  ): Promise<{ createdPolizas: Poliza[]; count: number; failedCount: number; errors: Array<{ cfdiId: string; uuid?: string; error: string }> }> {
    return runSupabaseBatchAutoPoliza(cfdiIds, options, onProgress);
  },

  async deleteCfdi(cfdiId: string): Promise<{ deleted: boolean }> {
    return deleteCloudCfdi(supabase, cfdiId);
  }
};

export async function deleteCloudCfdi(db: typeof supabase, cfdiId: string): Promise<{ deleted: boolean }> {
  if (!db) return { deleted: false };
  const { data: cfdiRow, error: readError } = await db
    .from('cfdi_documents')
    .select('company_id, fecha, fecha_pago, tipo_comprobante, poliza_id, xml_raw')
    .eq('id', cfdiId)
    .maybeSingle();

  if (readError) throw new Error(readError.message);
  if (!cfdiRow) return { deleted: false };
  if (cfdiRow.poliza_id) {
    throw new Error('No se puede eliminar un CFDI asociado a una póliza contable activa');
  }

  const period = resolveCfdiEffectivePeriod({
    tipoComprobante: cfdiRow.tipo_comprobante, fecha: cfdiRow.fecha,
    fechaPago: resolveCfdiPaymentDate(cfdiRow)
  });
  if (!period) throw new Error('No se pudo determinar el periodo del CFDI para validar el candado.');
  await assertSupabasePeriodOpen(cfdiRow.company_id, period.ejercicio, period.periodo, db);

  // La fila puede cambiar entre la lectura del periodo y la confirmación de la baja.
  const target = db.from('cfdi_documents').delete()
    .eq('id', cfdiId)
    .eq('company_id', cfdiRow.company_id)
    .eq('tipo_comprobante', cfdiRow.tipo_comprobante)
    .eq('fecha', cfdiRow.fecha)
    .is('poliza_id', null);
  const current = cfdiRow.fecha_pago === null
    ? target.is('fecha_pago', null)
    : target.eq('fecha_pago', cfdiRow.fecha_pago);
  const { data, error } = await current.select('id').maybeSingle();
  if (error) throw new Error(error.message);
  return { deleted: data?.id === cfdiId };
}
