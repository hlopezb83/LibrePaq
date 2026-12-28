import { readRows, readRowId } from './validated-rows';
import { periods as periodRows } from './query-contracts';
import { getRequiredSupabase, isCiMockSupabaseMode, supabase } from '../supabase';
import type { PolizaType } from '../../shared/types';
import { resolvePolizaYearPeriod } from '../../shared/date-utils';
import { validateDoubleEntryMovements } from '../../shared/accounting-engine';
import { logCompanyAuditEvent } from './audit-logger';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import { restorePolizaHeaderRow, updatePolizaHeaderWithFolioRetry } from './supabase-polizas-cfdi-helpers';
import { assertSupabasePeriodOpen, buildPolizaMovementInsertRows, clearSupabaseBankMatchesForPoliza, collectPolizaCfdiUuids, fetchPolizaCfdisMap, type PolizaMovementInput, resolveAccountsMap, resolveNextSupabasePolizaFolio, sortPolizaMovementRows, syncUpdatedPolizaCfdiLink } from './supabase-polizas-mappers';
import { callUpsertPolizaAtomicRpc } from './supabase-poliza-atomic';

export async function assertDependentBankLocksOpen(companyId: string, polizaId: string, movIds: readonly string[]): Promise<void> {
  if (!supabase) return;
  const periods = new Set<string>();
  const addLinePeriods = async (col: string, vals: readonly string[]) => {
    for (const chunk of chunkArray(vals, 100)) {
      const { data, error } = await supabase!.from('bank_statement_lines').select('ejercicio, periodo').eq('company_id', companyId).in(col, chunk);
      if (error) throw new Error(error.message);
      for (const r of periodRows.parse(data || [])) {
        if (r.ejercicio && r.periodo) periods.add(`${r.ejercicio}:${r.periodo}`);
      }
    }
  };
  const { data: mRows, error: mErr } = await supabase
    .from('bank_statement_matches').select('bank_line_id').eq('company_id', companyId).eq('poliza_id', polizaId);
  if (mErr) throw new Error(mErr.message);
  await addLinePeriods('matched_movement_id', movIds);
  await addLinePeriods('id', Array.from(new Set(readRows(mRows ?? []).map(r => readRowId(r.bank_line_id)))));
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

export const polizaUpdates = {
  async updatePoliza(
    polizaId: string,
    payload: {
      tipo: PolizaType;
      fecha: string;
      periodo?: number | null;
      concepto: string;
      preserveUnlinkedCfdi?: boolean;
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
      polizaId, payload.movements, accMap, payload.concepto, primaryNextUuid, payload.preserveUnlinkedCfdi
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
};
