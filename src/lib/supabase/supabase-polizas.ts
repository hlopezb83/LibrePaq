import { getRequiredSupabase, isCiMockSupabaseMode, supabase } from '../supabase';
import type { Poliza, PolizaType } from '../../shared/types';
import { resolvePolizaYearPeriod } from '../../shared/date-utils';
import { validateDoubleEntryMovements } from '../../shared/accounting-engine';
import { logCompanyAuditEvent } from './audit-logger';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import {
  cleanupDeletedPolizaLinks,
  insertPolizaHeaderWithFolioRetry,
  restorePolizaHeaderRow,
  updatePolizaHeaderWithFolioRetry
} from './supabase-polizas-cfdi-helpers';
import {
  revertSupabaseAssetLinksForDeletedPoliza,
  snapshotPolizaForAssetRevert
} from './supabase-polizas-asset-links';
import {
  assertSupabasePeriodOpen,
  buildPolizaMovementInsertRows,
  clearSupabaseBankMatchesForPoliza,
  collectPolizaCfdiUuids,
  fetchPolizaCfdisMap,
  mapSupabasePoliza,
  type PolizaMovementInput,
  resolveAccountsMap,
  resolveNextSupabasePolizaFolio,
  sortPolizaMovementRows,
  syncUpdatedPolizaCfdiLink
} from './supabase-polizas-mappers';

export { mapSupabasePoliza, assertSupabasePeriodOpen };

export const isMissingPolizaRpc = (err: { code?: string; message?: string } | null) =>
  /42883|PGRST202|does not exist|Could not find the function|ENOTFOUND ci-mock\.supabase\.co/i.test(
    `${err?.code ?? ''} ${err?.message ?? ''}`
  );

async function callUpsertPolizaAtomicRpc(
  companyId: string,
  poliza: Record<string, unknown>,
  movements: unknown[],
  cfdiUuids: string[]
): Promise<{ used: boolean; folio?: number; reviewStatus?: string }> {
  if (!supabase || typeof supabase.rpc !== 'function') return { used: false };
  const { data, error } = await supabase.rpc('upsert_poliza_atomic', {
    p_company_id: companyId,
    p_poliza: poliza,
    p_movements: movements,
    p_cfdi_uuids: cfdiUuids
  });
  if (!error && data) {
    const parsed = data as { folio?: number; reviewStatus?: string };
    return { used: true, folio: Number(parsed.folio || 1), reviewStatus: parsed.reviewStatus };
  }
  if (error && !isMissingPolizaRpc(error)) throw new Error(error.message);
  return { used: false };
}

async function assertDependentBankLocksOpen(companyId: string, polizaId: string, movIds: readonly string[]): Promise<void> {
  if (!supabase) return;
  const periods = new Set<string>();
  const addLinePeriods = async (col: string, vals: readonly string[]) => {
    for (const chunk of chunkArray(vals, 100)) {
      const { data, error } = await supabase!.from('bank_statement_lines').select('ejercicio, periodo').eq('company_id', companyId).in(col, chunk);
      if (error) throw new Error(error.message);
      for (const r of (data || []) as Array<{ ejercicio?: number; periodo?: number }>) {
        if (r.ejercicio && r.periodo) periods.add(`${r.ejercicio}:${r.periodo}`);
      }
    }
  };
  const { data: mRows, error: mErr } = await supabase
    .from('bank_statement_matches').select('bank_line_id').eq('company_id', companyId).eq('poliza_id', polizaId);
  if (mErr) throw new Error(mErr.message);
  await addLinePeriods('matched_movement_id', movIds);
  await addLinePeriods('id', Array.from(new Set((mRows || []).map((r: { bank_line_id?: string }) => r.bank_line_id).filter(Boolean) as string[])));
  for (const key of periods) {
    const [y, p] = key.split(':').map(Number);
    if (y && p) await assertSupabasePeriodOpen(companyId, y, p);
  }
}

async function loadUpdatePolizaSnapshots(
  compId: string,
  polizaId: string,
  existingPol: { tipo: unknown; folio: unknown; cfdi_uuid: unknown },
  payloadTipo: PolizaType,
  newYear: number,
  newPeriod: number,
  periodOrTypeChanged: boolean
) {
  const initialFolio = periodOrTypeChanged
    ? await resolveNextSupabasePolizaFolio(compId, payloadTipo, newYear, newPeriod)
    : Number(existingPol.folio);
  const oldMovs = sortPolizaMovementRows(
    await fetchAllRows(async (from, to) =>
      getRequiredSupabase().from('poliza_movements').select('*').eq('poliza_id', polizaId).order('id', { ascending: true }).range(from, to)
    )
  );
  const prevLinksMap = await fetchPolizaCfdisMap([polizaId]);
  const prevUuids = collectPolizaCfdiUuids(
    existingPol.cfdi_uuid ? String(existingPol.cfdi_uuid) : null,
    prevLinksMap.get(polizaId),
    oldMovs.map((m) => ({ cfdiUuid: m.cfdi_uuid ? String(m.cfdi_uuid) : null }))
  );
  const oldMovIds = oldMovs.map((m) => String(m.id));
  await assertDependentBankLocksOpen(compId, polizaId, oldMovIds);
  return { initialFolio, oldMovs, prevUuids, oldMovIds };
}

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

    const rpcRes = await callUpsertPolizaAtomicRpc(payload.companyId, {
      id: polizaId, tipo: payload.tipo, fecha: payload.fecha, ejercicio: year, periodo: period,
      concepto: payload.concepto.trim(), cfdiUuid: primaryUuid, origin: payload.origin || 'MANUAL',
      reversedPolizaId: payload.reversedPolizaId ?? null, systemJobKey: payload.systemJobKey ?? null,
      ...(payload.reviewStatus ? { reviewStatus: payload.reviewStatus } : {}), createdAt: now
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
      { id: polizaId, company_id: payload.companyId, tipo: payload.tipo, folio: nextFolio, fecha: payload.fecha, ejercicio: year, periodo: period, concepto: payload.concepto, cfdi_uuid: primaryUuid, origin: payload.origin || 'MANUAL', reversed_poliza_id: payload.reversedPolizaId ?? null, system_job_key: payload.systemJobKey ?? null, review_status: rpcRes.reviewStatus ?? payload.reviewStatus ?? 'APROBADA', created_at: now },
      movementsToInsert,
      allUuids.map((u) => ({ cfdi_uuid: u }))
    );
  },

  async updatePoliza(
    polizaId: string,
    payload: {
      tipo: PolizaType;
      fecha: string;
      periodo?: number | null;
      concepto: string;
      cfdiUuid?: string | null;
      cfdiUuids?: string[];
      movements: PolizaMovementInput[];
    }
  ): Promise<{ updated: boolean }> {
    if (!supabase) throw new Error('Supabase no disponible');

    const { data: existingPol } = await supabase
      .from('polizas')
      .select('company_id, ejercicio, periodo, tipo, folio, fecha, concepto, cfdi_uuid')
      .eq('id', polizaId)
      .maybeSingle();

    if (!existingPol) {
      throw new Error('Póliza no encontrada.');
    }

    const compId = String(existingPol.company_id);
    const origYear = Number(existingPol.ejercicio);
    const origPeriod = Number(existingPol.periodo);

    const mockMode = isCiMockSupabaseMode();
    if (mockMode) await assertSupabasePeriodOpen(compId, origYear, origPeriod);

    const accMap = await resolveAccountsMap(compId);
    validateDoubleEntryMovements(payload.movements, accMap);

    const explicitPeriodo =
      payload.periodo !== undefined
        ? (payload.periodo ?? undefined)
        : payload.fecha === existingPol.fecha
          ? origPeriod
          : undefined;
    const resolved = resolvePolizaYearPeriod(payload.fecha, explicitPeriodo, origYear, origPeriod);
    const newYear = resolved.ejercicio;
    const newPeriod = resolved.periodo;

    if (mockMode && (newYear !== origYear || newPeriod !== origPeriod)) {
      await assertSupabasePeriodOpen(compId, newYear, newPeriod);
    }

    const periodOrTypeChanged =
      payload.tipo !== existingPol.tipo || newYear !== origYear || newPeriod !== origPeriod;
    const nextUuids = collectPolizaCfdiUuids(payload.cfdiUuid, payload.cfdiUuids, payload.movements);
    const primaryNextUuid = payload.cfdiUuid?.trim().toUpperCase() || nextUuids[0] || null;
    const movementsToInsert = buildPolizaMovementInsertRows(
      polizaId, payload.movements, accMap, payload.concepto, primaryNextUuid
    );

    let snap: Awaited<ReturnType<typeof loadUpdatePolizaSnapshots>> | null = mockMode
      ? await loadUpdatePolizaSnapshots(compId, polizaId, existingPol, payload.tipo, newYear, newPeriod, periodOrTypeChanged)
      : null;

    const rpcRes = await callUpsertPolizaAtomicRpc(compId, {
      id: polizaId, tipo: payload.tipo, folio: periodOrTypeChanged ? null : Number(existingPol.folio),
      fecha: payload.fecha, ejercicio: newYear, periodo: newPeriod, concepto: payload.concepto.trim(), cfdiUuid: primaryNextUuid
    }, movementsToInsert, nextUuids);
    let nextFolio = rpcRes.folio ?? snap?.initialFolio ?? Number(existingPol.folio);

    if (!rpcRes.used) {
      if (!snap) {
        await assertSupabasePeriodOpen(compId, origYear, origPeriod);
        if (newYear !== origYear || newPeriod !== origPeriod) await assertSupabasePeriodOpen(compId, newYear, newPeriod);
        snap = await loadUpdatePolizaSnapshots(compId, polizaId, existingPol, payload.tipo, newYear, newPeriod, periodOrTypeChanged);
      }
      await clearSupabaseBankMatchesForPoliza(compId, polizaId, snap.oldMovIds);
      nextFolio = await updatePolizaHeaderWithFolioRetry({
        polizaId, tipo: payload.tipo, initialFolio: snap.initialFolio, concepto: payload.concepto.trim(),
        fecha: payload.fecha, year: newYear, period: newPeriod, primaryUuid: primaryNextUuid,
        allowFolioRetry: periodOrTypeChanged,
        resolveNextFolio: () => resolveNextSupabasePolizaFolio(compId, payload.tipo, newYear, newPeriod)
      });
      const { error: delErr } = await supabase.from('poliza_movements').delete().eq('poliza_id', polizaId);
      if (delErr) {
        await restorePolizaHeaderRow(polizaId, existingPol);
        throw new Error(delErr.message);
      }
      if (movementsToInsert.length > 0) {
        for (const chunk of chunkArray(movementsToInsert, 200)) {
          const { error: insErr } = await supabase.from('poliza_movements').insert(chunk);
          if (insErr) {
            await supabase.from('poliza_movements').delete().eq('poliza_id', polizaId);
            for (const oldChunk of chunkArray(snap.oldMovs, 200)) await supabase.from('poliza_movements').insert(oldChunk);
            await restorePolizaHeaderRow(polizaId, existingPol);
            throw new Error(`Error al insertar nuevos movimientos: ${insErr.message}. Se restauró la póliza previa.`);
          }
        }
      }
      await syncUpdatedPolizaCfdiLink(compId, polizaId, snap.prevUuids, nextUuids);
    }

    logCompanyAuditEvent({
      companyId: compId,
      action: 'POLIZA_UPDATE',
      entityType: 'poliza',
      entityId: polizaId,
      metadata: { tipo: payload.tipo, folio: nextFolio, ejercicio: newYear, periodo: newPeriod }
    });

    return { updated: true };
  },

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
