import { supabase } from '../supabase';
import { chunkArray } from '../../shared/array-utils';
import { computeCxcCxpAging } from '../../shared/accounting-engine';
import { dedupe69BRecordsByPrecedence } from '../sat-69b-storage';
import type { CxcCxpAgingResponse } from '../../shared/types';
import type { Cloud69BMatch, SatBatchVerifyResultWithErrors } from '../data-client.types';
import { supabaseCfdi } from './supabase-cfdi';
import { extractEdgeErrorMessage, checkRfcsAgainstCloud69B } from './supabase-sat-69b';
export { checkRfcsAgainstCloud69B, upsert69BBatchToCloud } from './supabase-sat-69b';

export { dedupe69BRecordsByPrecedence };

export type { Cloud69BMatch, SatBatchVerifyResultWithErrors };

interface SatVerifyEdgeItemResult {
  cfdiId: string;
  uuid: string;
  ok: boolean;
  statusSat: string | null;
  validacionEfos: string | null;
  polizaId: string | null;
  cancelledWithPoliza: boolean;
  updated: boolean;
  /** El mes efectivo del CFDI está cerrado: el servidor consultó al SAT pero NO mutó `status_sat`. */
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
    const cfdis = await supabaseCfdi.getCfdis(companyId, { includeXml: false });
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
      status_sat?: string | null;
    }> = [];

    for (const idChunk of chunkArray(uniqueIds, 100)) {
      const { data, error } = await supabase
        .from('cfdi_documents')
        .select('id, poliza_id, status_sat')
        .eq('company_id', companyId)
        .in('id', idChunk);
      if (error) throw new Error(error.message);
      if (data) cfdiRows.push(...(data as typeof cfdiRows));
    }

    if (cfdiRows.length === 0) {
      return { checkedCount: 0, updatedCount: 0, cancelledWithPolizaCount: 0, failedCount: 0, errors: [], items: [] };
    }

    const polizaById = new Map(cfdiRows.map((r) => [r.id, Boolean(r.poliza_id)]));
    const existingStatusById = new Map(cfdiRows.map((r) => [r.id, String(r.status_sat || '').toUpperCase()]));
    const allItems: SatBatchVerifyResultWithErrors['items'] = [];
    const errors: Array<{ cfdiId: string; uuid: string; error: string }> = [];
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

      for (const res of edgeData?.results ?? []) {
        const hadPoliza = polizaById.get(res.cfdiId) ?? Boolean(res.polizaId);
        const rawStatus = String(res.statusSat || existingStatusById.get(res.cfdiId) || '').toUpperCase();
        if (!res.ok) {
          errors.push({
            cfdiId: res.cfdiId,
            uuid: res.uuid,
            error: res.error || 'Timeout o error consultando al SAT'
          });
          if (rawStatus === 'CANCELADO' || rawStatus === 'VIGENTE') {
            allItems.push({
              cfdiId: res.cfdiId,
              uuid: res.uuid,
              statusSat: rawStatus,
              hadPoliza,
              cancelledWithPoliza: rawStatus === 'CANCELADO' && hadPoliza,
              validacionEfos: res.validacionEfos || 'NO_VERIFICADO'
            });
          }
          continue;
        }
        const statusSat: 'VIGENTE' | 'CANCELADO' =
          rawStatus === 'CANCELADO' ? 'CANCELADO' : 'VIGENTE';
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
