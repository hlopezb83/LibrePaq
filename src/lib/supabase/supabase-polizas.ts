import { usesReview } from '../bank-review';
import { getRequiredSupabase, isCiMockSupabaseMode, supabase } from '../supabase';
import type { Poliza, PolizaType } from '../../shared/types';
import { resolvePolizaYearPeriod } from '../../shared/date-utils';
import { validateDoubleEntryMovements } from '../../shared/accounting-engine';
import { logCompanyAuditEvent } from './audit-logger';
import { fetchAllRows } from './supabase-pagination';
import { cleanupDeletedPolizaLinks, insertPolizaHeaderWithFolioRetry } from './supabase-polizas-cfdi-helpers';
import { revertSupabaseAssetLinksForDeletedPoliza, snapshotPolizaForAssetRevert } from './supabase-polizas-asset-links';
import { assertSupabasePeriodOpen, buildPolizaMovementInsertRows, clearSupabaseBankMatchesForPoliza, collectPolizaCfdiUuids, fetchPolizaCfdisMap, mapSupabasePoliza, type PolizaMovementInput, resolveAccountsMap, resolveNextSupabasePolizaFolio, syncUpdatedPolizaCfdiLink } from './supabase-polizas-mappers';
import { isMissingPolizaRpc, callUpsertPolizaAtomicRpc } from './supabase-poliza-atomic';
export { isMissingPolizaRpc } from './supabase-poliza-atomic';
import { assertDependentBankLocksOpen, polizaUpdates } from './supabase-poliza-update';

export { mapSupabasePoliza, assertSupabasePeriodOpen };

export const supabasePolizas = {
  async getPolizas(companyId: string, year?: number, period?: number | 'ALL', polizaId?: string): Promise<Poliza[]> {
    if (!supabase) return [];
    const data = await fetchAllRows(async (from, to) => {
      let query = getRequiredSupabase()
        .from('polizas')
        .select('*, poliza_movements(*)')
        .eq('company_id', companyId);

      if (polizaId) query = query.eq('id', polizaId);
      if (year) query = query.eq('ejercicio', year);
      if (typeof period === 'number') query = query.eq('periodo', period);

      return query
        .order('ejercicio', { ascending: false }).order('periodo', { ascending: false })
        .order('fecha', { ascending: false }).order('folio', { ascending: false }).order('id', { ascending: true })
        .range(from, to);
    });
    const ids = data.map((r) => String((r as Record<string, unknown>).id));
    const cfdisMap = await fetchPolizaCfdisMap(ids);
    return data.map((row) => {
      const rec = row as Record<string, unknown>;
      const links = (cfdisMap.get(String(rec.id)) ?? []).map((u) => ({ cfdi_uuid: u }));
      return mapSupabasePoliza(rec, rec.poliza_movements, links);
    });
  },

  async createPoliza(payload: {
    id?: string; companyId: string; tipo: PolizaType; fecha: string; concepto: string;
    cfdiUuid?: string | null; cfdiUuids?: string[]; origin?: 'MANUAL' | 'ADD_AUTO' | 'CIERRE_ANUAL';
    ejercicio?: number; periodo?: number; reversedPolizaId?: string | null;
    systemJobKey?: string | null; reviewStatus?: 'BORRADOR' | 'REVISADA' | 'APROBADA';
    movements: PolizaMovementInput[];
  }): Promise<Poliza> {
    if (!supabase) throw new Error('Supabase no disponible');

    const resolved = resolvePolizaYearPeriod(payload.fecha, payload.periodo, payload.ejercicio);
    const year = resolved.ejercicio;
    const period = resolved.periodo;

    // Candado Fiscal: Garantizar que el periodo de la póliza no esté cerrado
    await assertSupabasePeriodOpen(payload.companyId, year, period);

    const accMap = await resolveAccountsMap(payload.companyId);
    // Validar partida doble contable y existencia de cuentas en catálogo
    validateDoubleEntryMovements(payload.movements, accMap);

    const allUuids = collectPolizaCfdiUuids(payload.cfdiUuid, payload.cfdiUuids, payload.movements);
    const primaryUuid = payload.cfdiUuid?.trim().toUpperCase() || allUuids[0] || null;
    const polizaId = payload.id || `pol_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const movementsToInsert = buildPolizaMovementInsertRows(
      polizaId, payload.movements, accMap, payload.concepto, primaryUuid
    );

    const draft = payload.origin === 'ADD_AUTO' && await usesReview(payload.companyId);
    const rpcRes = await callUpsertPolizaAtomicRpc(payload.companyId, {
      id: polizaId, tipo: payload.tipo, fecha: payload.fecha, ejercicio: year, periodo: period,
      concepto: payload.concepto.trim(), cfdiUuid: primaryUuid, origin: payload.origin || 'MANUAL',
      reversedPolizaId: payload.reversedPolizaId ?? null, systemJobKey: payload.systemJobKey ?? null,
      ...(draft ? { reviewStatus: 'BORRADOR' } : payload.reviewStatus ? { reviewStatus: payload.reviewStatus } : {}), createdAt: now
    }, movementsToInsert, allUuids);
    let nextFolio = rpcRes.folio ?? 1;

    if (!rpcRes.used) {
      const initialFolio = await resolveNextSupabasePolizaFolio(payload.companyId, payload.tipo, year, period);
      nextFolio = await insertPolizaHeaderWithFolioRetry({
        polizaId, companyId: payload.companyId, tipo: payload.tipo, initialFolio, fecha: payload.fecha,
        year, period, concepto: payload.concepto.trim(), primaryUuid, origin: payload.origin || 'MANUAL',
        createdAt: now, resolveNextFolio: () => resolveNextSupabasePolizaFolio(payload.companyId, payload.tipo, year, period)
      });
      if (movementsToInsert.length > 0) {
        const { error: movErr } = await supabase.from('poliza_movements').insert(movementsToInsert);
        if (movErr) {
          await supabase.from('polizas').delete().eq('id', polizaId).eq('company_id', payload.companyId);
          throw new Error(movErr.message);
        }
      }
      await syncUpdatedPolizaCfdiLink(payload.companyId, polizaId, [], allUuids);
    }

    logCompanyAuditEvent({ companyId: payload.companyId, action: 'POLIZA_CREATE', entityType: 'poliza', entityId: polizaId, metadata: { tipo: payload.tipo, folio: nextFolio, ejercicio: year, periodo: period } });

    return mapSupabasePoliza(
      { id: polizaId, company_id: payload.companyId, tipo: payload.tipo, folio: nextFolio, fecha: payload.fecha, ejercicio: year, periodo: period, concepto: payload.concepto, cfdi_uuid: primaryUuid, origin: payload.origin || 'MANUAL', reversed_poliza_id: payload.reversedPolizaId ?? null, system_job_key: payload.systemJobKey ?? null, review_status: draft ? 'BORRADOR' : rpcRes.reviewStatus ?? payload.reviewStatus ?? 'APROBADA', created_at: now },
      movementsToInsert,
      allUuids.map((u) => ({ cfdi_uuid: u }))
    );
  },

  ...polizaUpdates,

  async deletePoliza(polizaId: string, opts: { skipAssetRevert?: boolean } = {}): Promise<{ deleted: boolean }> {
    if (!supabase) return { deleted: false };
    const { data: existingPol } = await supabase
      .from('polizas').select('company_id, ejercicio, periodo').eq('id', polizaId).maybeSingle();
    if (!existingPol) throw new Error('Póliza no encontrada.');

    const compId = String(existingPol.company_id);
    const mockMode = isCiMockSupabaseMode();
    let assetSnapshot = !opts.skipAssetRevert && mockMode ? await snapshotPolizaForAssetRevert(compId, polizaId) : null;
    let deletedByRpc = false;
    if (typeof supabase.rpc === 'function') {
      const { error: rpcErr } = await supabase.rpc('delete_poliza_atomic', { p_company_id: compId, p_poliza_id: polizaId });
      if (!rpcErr) deletedByRpc = true;
      else if (!isMissingPolizaRpc(rpcErr)) throw new Error(rpcErr.message);
    }
    if (!deletedByRpc) {
      if (!opts.skipAssetRevert && !assetSnapshot) assetSnapshot = await snapshotPolizaForAssetRevert(compId, polizaId);
      await assertSupabasePeriodOpen(compId, Number(existingPol.ejercicio), Number(existingPol.periodo));
      const { data: preMovs } = await supabase.from('poliza_movements').select('id').eq('poliza_id', polizaId);
      await assertDependentBankLocksOpen(compId, polizaId, (preMovs || []).map((m: { id: string }) => m.id));
      const movIds = await cleanupDeletedPolizaLinks(compId, polizaId);
      await clearSupabaseBankMatchesForPoliza(compId, polizaId, movIds);
      const { error: invErr } = await supabase.from('inventory_periods').update({ poliza_id: null }).eq('company_id', compId).eq('poliza_id', polizaId);
      if (invErr) throw new Error(invErr.message);
      const { error } = await supabase.from('polizas').delete().eq('id', polizaId).eq('company_id', compId);
      if (error) throw new Error(error.message);
    }
    if (assetSnapshot && !deletedByRpc) await revertSupabaseAssetLinksForDeletedPoliza(assetSnapshot);
    logCompanyAuditEvent({ companyId: compId, action: 'POLIZA_DELETE', entityType: 'poliza', entityId: polizaId, metadata: { ejercicio: Number(existingPol.ejercicio), periodo: Number(existingPol.periodo) } });
    return { deleted: true };
  },

  async transitionPolizaReviewStatus(companyId: string, polizaId: string, reviewStatus: 'BORRADOR' | 'REVISADA' | 'APROBADA') {
    if (!supabase) throw new Error('Supabase no disponible');
    const { data, error } = await supabase.rpc('transition_poliza_review_status_atomic', { p_company_id: companyId, p_poliza_id: polizaId, p_target_status: reviewStatus });
    if (error) throw new Error(error.message);
    return (data as { id: string; companyId: string; reviewStatus: string }) || { id: polizaId, companyId, reviewStatus };
  }
};
