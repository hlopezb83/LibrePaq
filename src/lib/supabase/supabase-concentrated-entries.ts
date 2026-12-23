import type { SupabaseClient } from '@supabase/supabase-js';
import type { ConcentratedPolizaGroup } from '../../shared/engine/auto-poliza-batch';

export function prepareDeductionUpdate(
  client: SupabaseClient, polizaId: string, grp: ConcentratedPolizaGroup, effectiveDedByCfdiId: ReadonlyMap<string, number>
) {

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
  return updateDeductiblePcts;
}

export function buildConcentratedEntries(companyId: string, grp: ConcentratedPolizaGroup, businessSegmentId?: string | null, pilot = true) {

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
    ...(pilot && m.cargoMe !== undefined ? { cargo_me: m.cargoMe } : {}),
    ...(pilot && m.abonoMe !== undefined ? { abono_me: m.abonoMe } : {}),
    ...(pilot && m.tipoCambio !== undefined ? { tipo_cambio: m.tipoCambio } : {}),
    cfdi_uuid: m.cfdiUuid,
    business_segment_id: segmentId
  }));

  const pcRows = grp.cfdiUuids.map((u) => ({
    id: `pc_${crypto.randomUUID().slice(0, 12)}`,
    company_id: companyId,
    poliza_id: polizaId,
    cfdi_uuid: u
  }));
  return { polizaId, now, movRows, pcRows };
}
