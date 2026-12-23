import { supabase } from '../supabase';
import { chunkArray } from '../../shared/array-utils';
import { computeCxcCxpAging } from '../../shared/accounting-engine';
import { dedupe69BRecordsByPrecedence } from '../sat-69b-storage';
import type { CxcCxpAgingResponse } from '../../shared/types';
import type { SatBatchVerifyResultWithErrors } from '../data-client.types';
import { supabaseCfdi } from './supabase-cfdi';
import { extractEdgeErrorMessage, checkRfcsAgainstCloud69B } from './supabase-sat-69b';
export { checkRfcsAgainstCloud69B, upsert69BBatchToCloud } from './supabase-sat-69b';

export { dedupe69BRecordsByPrecedence };

export type { SatBatchVerifyResultWithErrors };

interface SatVerifyEdgeItemResult {
  cfdiId: string;
  uuid: string;
  ok: boolean;
  statusSat: string | null;
  evidenceSaved?: boolean;
  codigoEstatus?: string | null;
  validacionEfos: string | null;
  polizaId: string | null;
  cancelledWithPoliza: boolean;
  updated: boolean;
  /** El periodo puede permanecer cerrado al sincronizar la vigencia. */
  periodLocked?: boolean;
  error?: string;
}

interface SatVerifyEdgeResponse {
  ok: boolean;
  error?: string;
  results?: SatVerifyEdgeItemResult[];
}

export const supabaseCxcSat = {
  async getCxcCxpAging(companyId: string, asOfIso?: string): Promise<CxcCxpAgingResponse> {
    const cfdis = await supabaseCfdi.getCfdis(companyId, { includeXml: false, portfolioOnly: true });
    return computeCxcCxpAging({ companyId, cfdis, asOfIso });
  },

  checkRfcsAgainstCloud69B,

  async verifyCfdisSatBatch(
    companyId: string,
    cfdiIds: string[]
  ): Promise<SatBatchVerifyResultWithErrors> {
    if (!supabase) throw new Error('Supabase no disponible');

    const uniqueIds = Array.from(
      new Set(cfdiIds.map((id) => String(id || '').trim()).filter(Boolean))
    );
    if (uniqueIds.length === 0) {
      return { checkedCount: 0, updatedCount: 0, cancelledWithPolizaCount: 0, failedCount: 0, errors: [], items: [] };
    }

    const cfdiRows: Array<{
      id: string;
      poliza_id: string | null;
      uuid: string;
    }> = [];

    for (const idChunk of chunkArray(uniqueIds, 100)) {
      const { data, error } = await supabase
        .from('cfdi_documents')
        .select('id, poliza_id, uuid')
        .eq('company_id', companyId)
        .in('id', idChunk);
      if (error) throw new Error(error.message);
      if (data) cfdiRows.push(...(data as typeof cfdiRows));
    }

    const returnedIds = new Set(cfdiRows.map(r => r.id));
    const allItems: SatBatchVerifyResultWithErrors['items'] = [];
    const errors: Array<{ cfdiId: string; uuid: string; error: string }> = uniqueIds
      .filter(id => !returnedIds.has(id))
      .map(cfdiId => ({ cfdiId, uuid: '', error: 'Sin verificar. No se encontró el comprobante en la empresa.' }));
    let updatedCount = 0;
    let periodLockedCount = 0;

    for (const batchRows of chunkArray(cfdiRows, 50)) {
      // El servidor ignora cualquier dato fiscal del cliente: lee uuid/RFCs/Total (xml_raw) de cfdi_documents.
      const itemsPayload = batchRows.map((r) => ({ cfdiId: r.id }));

      const { data: edgeData, error: edgeError } =
        await supabase.functions.invoke<SatVerifyEdgeResponse>('sat-status-verify', {
          body: {
            action: 'VERIFY_BATCH',
            companyId,
            items: itemsPayload
          }
        });

      if (edgeError) throw new Error(await extractEdgeErrorMessage(edgeError));
      if (edgeData && !edgeData.ok) {
        throw new Error(edgeData.error || 'Error verificando CFDIs ante el SAT');
      }

      for (const row of batchRows) {
        const matches = edgeData?.results?.filter(item => item.cfdiId === row.id) ?? [];
        const res = matches.length === 1 ? matches[0] : undefined;
        const statusSat = res?.statusSat;
        if (!edgeData?.ok || !res?.ok || res.evidenceSaved !== true || !/^S\s*-/.test(res.codigoEstatus ?? '') ||
            !row.uuid || res.uuid?.toUpperCase() !== row.uuid.toUpperCase() ||
            (statusSat !== 'CANCELADO' && statusSat !== 'VIGENTE')) {
          errors.push({ cfdiId: row.id, uuid: row.uuid, error: res?.error || 'Sin verificar. Falta la confirmación del SAT o de su registro.' });
          continue;
        }
        const hadPoliza = Boolean(row.poliza_id || res.polizaId);
        const cancelledWithPoliza =
          Boolean(res.cancelledWithPoliza) || (statusSat === 'CANCELADO' && hadPoliza);
        if (res.updated) updatedCount += 1;
        if (res.periodLocked) periodLockedCount += 1;
        allItems.push({
          cfdiId: res.cfdiId,
          uuid: res.uuid,
          statusSat,
          hadPoliza,
          cancelledWithPoliza,
          validacionEfos: res.validacionEfos || 'NO_VERIFICADO'
        });
      }
    }

    return {
      checkedCount: allItems.length,
      updatedCount,
      cancelledWithPolizaCount: allItems.filter((item) => item.cancelledWithPoliza).length,
      periodLockedCount,
      failedCount: errors.length,
      errors,
      items: allItems
    };
  }
};
