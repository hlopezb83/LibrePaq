import { usesReview } from '../bank-review';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConcentratedPolizaGroup } from '../../shared/engine/auto-poliza-batch';
import type { Poliza } from '../../shared/types';
import { logCompanyAuditEvent } from './audit-logger';
import { createAutoPolizaHeader } from './supabase-cfdi-poliza-persist';
import { chunkArray } from './supabase-pagination';
import { mapSupabasePoliza } from './supabase-polizas-mappers';
import { prepareDeductionUpdate, buildConcentratedEntries } from './supabase-concentrated-entries';

export async function persistConcentratedPolizaGroupWithClient(params: {
  client: SupabaseClient;
  companyId: string;
  grp: ConcentratedPolizaGroup;
  groupingMode: string;
  pilot?: boolean;
  effectiveDedByCfdiId: ReadonlyMap<string, number>;
  businessSegmentId?: string | null;
}): Promise<Poliza> {
  const { client, companyId, grp, groupingMode, effectiveDedByCfdiId, businessSegmentId } = params;
  const pilot = params.pilot ?? await usesReview(companyId);
  const { polizaId, now, movRows, pcRows } = buildConcentratedEntries(companyId, grp, businessSegmentId, pilot);

  const { header, atomic } = await createAutoPolizaHeader(client, companyId, {
    id: polizaId, tipo: grp.polizaType, fecha: grp.accountingDate, ejercicio: grp.year, periodo: grp.period,
    concepto: grp.concepto, cfdiUuid: grp.primaryUuid || null
  }, now, pilot, { p_movements: movRows, p_cfdi_uuids: grp.cfdiUuids, p_cfdi_ids: grp.cfdiIds });
  const updateDeductiblePcts = prepareDeductionUpdate(client, polizaId, grp, effectiveDedByCfdiId);

  if (atomic) {
    await updateDeductiblePcts();
  } else {
    if (movRows.length > 0) {
      const { error: movErr } = await client.from('poliza_movements').insert(movRows);
      if (movErr) {
        await client.from('polizas').delete().eq('id', polizaId);
        throw new Error(movErr.message);
      }
    }

    const rollbackClaimAndPoliza = async (idsToRelease: string[]) => {
      if (idsToRelease.length > 0) {
        await client
          .from('cfdi_documents')
          .update({ poliza_id: null })
          .eq('poliza_id', polizaId)
          .in('id', idsToRelease);
      }
      await client.from('polizas').delete().eq('id', polizaId);
    };

    const { data: claimedRows, error: linkErr } = await client
      .from('cfdi_documents')
      .update({ poliza_id: polizaId })
      .in('id', grp.cfdiIds)
      .is('poliza_id', null)
      .select('id');
    if (linkErr) {
      await client.from('polizas').delete().eq('id', polizaId);
      throw new Error(linkErr.message);
    }

    const claimedIds = (claimedRows ?? []).map((r: { id: string }) => String(r.id));
    if (claimedIds.length !== grp.cfdiIds.length) {
      await rollbackClaimAndPoliza(claimedIds);
      throw new Error('Uno o más CFDIs del lote ya fueron contabilizados concurrentemente.');
    }

    await updateDeductiblePcts(() => rollbackClaimAndPoliza(claimedIds));

    for (const pcChunk of chunkArray(pcRows, 200)) {
      const { error: pcErr } = await client.from('poliza_cfdis').insert(pcChunk);
      if (pcErr) {
        const isMissingTable = pcErr.code === '42P01' || pcErr.code === 'PGRST205';
        if (!isMissingTable) {
          await rollbackClaimAndPoliza(claimedIds);
          throw new Error(pcErr.message);
        }
        break;
      }
    }
  }

  logCompanyAuditEvent({
    companyId,
    action: 'POLIZA_CREATE',
    entityType: 'poliza',
    entityId: polizaId,
    metadata: { origin: 'ADD_AUTO', groupingMode, cfdiUuids: grp.cfdiUuids, folio: header.folio }
  });

  return mapSupabasePoliza(header, movRows, pcRows);
}
