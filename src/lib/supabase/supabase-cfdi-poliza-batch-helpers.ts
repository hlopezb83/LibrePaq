import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConcentratedPolizaGroup } from '../../shared/engine/auto-poliza-batch';
import type { Poliza } from '../../shared/types';
import { logCompanyAuditEvent } from './audit-logger';
import { isMissingPolizaRpc, isUniqueFolioConflict } from './supabase-cfdi-poliza';
import { chunkArray } from './supabase-pagination';
import { mapSupabasePoliza } from './supabase-polizas-mappers';

const MAX_FOLIO_CONFLICT_RETRIES = 4;

export async function persistConcentratedPolizaGroupWithClient(params: {
  client: SupabaseClient;
  companyId: string;
  grp: ConcentratedPolizaGroup;
  groupingMode: string;
  effectiveDedByCfdiId: ReadonlyMap<string, number>;
  businessSegmentId?: string | null;
}): Promise<Poliza> {
  const { client, companyId, grp, groupingMode, effectiveDedByCfdiId, businessSegmentId } = params;
  const polizaId = `pol_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const segmentId = businessSegmentId?.trim() || null;

  const movRows = grp.movements.map((m, idx) => ({
    id: `mov_${polizaId}_${idx + 1}`,
    poliza_id: polizaId,
    account_id: m.accountId,
    account_code: m.accountCode,
    account_name: m.accountName,
    referencia: m.referencia || '',
    concepto: m.concepto || grp.concepto,
    cargo: Number(m.cargo || 0),
    abono: Number(m.abono || 0),
    cfdi_uuid: m.cfdiUuid,
    business_segment_id: segmentId
  }));

  const pcRows = grp.cfdiUuids.map((u) => ({
    id: `pc_${crypto.randomUUID().slice(0, 12)}`,
    company_id: companyId,
    poliza_id: polizaId,
    cfdi_uuid: u
  }));

  let polRow: {
    id: string;
    company_id: string;
    tipo: ConcentratedPolizaGroup['polizaType'];
    folio: number;
    fecha: string;
    ejercicio: number;
    periodo: number;
    concepto: string;
    cfdi_uuid: string | null;
    origin: 'ADD_AUTO';
    created_at: string;
  } | null = null;
  let nextFolio = 1;
  let usedAtomicRpc = false;

  if (typeof client.rpc === 'function') {
    const { data: rpcData, error: rpcErr } = await client.rpc('upsert_poliza_atomic', {
      p_company_id: companyId,
      p_poliza: {
        id: polizaId,
        tipo: grp.polizaType,
        fecha: grp.accountingDate,
        ejercicio: grp.year,
        periodo: grp.period,
        concepto: grp.concepto,
        cfdiUuid: grp.primaryUuid || null,
        origin: 'ADD_AUTO',
        createdAt: now
      },
      p_movements: movRows,
      p_cfdi_uuids: grp.cfdiUuids,
      p_cfdi_ids: grp.cfdiIds
    });
    if (!rpcErr && rpcData) {
      usedAtomicRpc = true;
      nextFolio = Number((rpcData as { folio?: number }).folio || 1);
      polRow = {
        id: polizaId,
        company_id: companyId,
        tipo: grp.polizaType,
        folio: nextFolio,
        fecha: grp.accountingDate,
        ejercicio: grp.year,
        periodo: grp.period,
        concepto: grp.concepto,
        cfdi_uuid: grp.primaryUuid || null,
        origin: 'ADD_AUTO',
        created_at: now
      };
    } else if (rpcErr && !isMissingPolizaRpc(rpcErr)) {
      throw new Error(rpcErr.message);
    }
  }

  const updateDeductiblePcts = async (onErrorRollback?: () => Promise<void>) => {
    const idsByDed = new Map<number, string[]>();
    for (const cid of grp.cfdiIds) {
      const pct = effectiveDedByCfdiId.get(cid);
      if (pct === undefined) continue;
      const list = idsByDed.get(pct) ?? [];
      list.push(cid);
      idsByDed.set(pct, list);
    }
    for (const [pct, pctIds] of idsByDed.entries()) {
      const { error: dedErr } = await client
        .from('cfdi_documents')
        .update({ deductible_pct: pct })
        .in('id', pctIds)
        .eq('poliza_id', polizaId);
      if (dedErr) {
        if (onErrorRollback) await onErrorRollback();
        throw new Error(dedErr.message);
      }
    }
  };

  if (usedAtomicRpc && polRow) {
    await updateDeductiblePcts();
  } else {
    let prevFolio = 0;

    for (let attempt = 0; attempt < MAX_FOLIO_CONFLICT_RETRIES; attempt += 1) {
      const { data: maxRows, error: maxErr } = await client
        .from('polizas')
        .select('folio')
        .eq('company_id', companyId)
        .eq('tipo', grp.polizaType)
        .eq('ejercicio', grp.year)
        .eq('periodo', grp.period)
        .order('folio', { ascending: false })
        .limit(1);
      if (maxErr) throw new Error(maxErr.message);

      nextFolio = Math.max(Number(maxRows?.[0]?.folio || 0) + 1, prevFolio + 1);
      const candidate = {
        id: polizaId,
        company_id: companyId,
        tipo: grp.polizaType,
        folio: nextFolio,
        fecha: grp.accountingDate,
        ejercicio: grp.year,
        periodo: grp.period,
        concepto: grp.concepto,
        cfdi_uuid: grp.primaryUuid || null,
        origin: 'ADD_AUTO' as const,
        created_at: now
      };
      const { error: polErr } = await client.from('polizas').insert(candidate);
      if (!polErr) {
        polRow = candidate;
        break;
      }
      if (isUniqueFolioConflict(polErr) && attempt < MAX_FOLIO_CONFLICT_RETRIES - 1) {
        prevFolio = nextFolio;
        continue;
      }
      throw new Error(polErr.message);
    }

    if (!polRow) {
      throw new Error('No se pudo asignar un folio único para la póliza concentrada.');
    }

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
    metadata: { origin: 'ADD_AUTO', groupingMode, cfdiUuids: grp.cfdiUuids, folio: nextFolio }
  });

  return mapSupabasePoliza(polRow, movRows, pcRows);
}
