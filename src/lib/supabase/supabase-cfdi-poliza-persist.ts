import { usesReview } from '../bank-review';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CfdiDocument, Poliza, PolizaType } from '../../shared/types';
import { logCompanyAuditEvent } from './audit-logger';
import { mapSupabasePoliza } from './supabase-polizas-mappers';

const MAX_FOLIO_ATTEMPTS = 4;

function isMissingPolizaRpc(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return /42883|PGRST202|does not exist|Could not find the function/i.test(
    `${err.code ?? ''} ${err.message ?? ''}`
  );
}

export function isUniqueFolioConflict(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  if (msg.includes('uq_polizas_auto_company_cfdi')) return false;
  if (msg.includes('uq_polizas_company_folio')) return true;
  return err.code === '23505' || msg.includes('23505') || msg.includes('duplicate key');
}

export async function createAutoPolizaHeader(
  client: SupabaseClient, companyId: string,
  header: Pick<Poliza, 'id' | 'tipo' | 'fecha' | 'ejercicio' | 'periodo' | 'concepto' | 'cfdiUuid'>,
  createdAt: string, pilot: boolean,
  entries: { p_movements: AutoPolizaMovementInsertRow[]; p_cfdi_uuids: string[]; p_cfdi_ids: string[]; p_deductible_pct?: number | null }
) {
  const { id, tipo, fecha, ejercicio, periodo, concepto, cfdiUuid } = header;
  const row = (folio: number) => ({
    id, company_id: companyId, tipo, folio, fecha, ejercicio, periodo, concepto, cfdi_uuid: cfdiUuid,
    origin: 'ADD_AUTO' as const, ...(pilot && { review_status: 'BORRADOR' }), created_at: createdAt
  });

  if (typeof client.rpc === 'function') {
    const { data, error } = await client.rpc('upsert_poliza_atomic', {
      p_company_id: companyId,
      p_poliza: { ...header, origin: 'ADD_AUTO', ...(pilot && { reviewStatus: 'BORRADOR' }), createdAt },
      ...entries
    });
    if (!error && data) return { header: row(Number(data.folio || 1)), atomic: true };
    if (error && !isMissingPolizaRpc(error)) throw new Error(error.message);
  }

  let previous = 0;
  for (let attempt = 1; ; attempt++) {
    const { data, error } = await client.from('polizas').select('folio')
      .eq('company_id', companyId).eq('tipo', tipo).eq('ejercicio', ejercicio).eq('periodo', periodo)
      .order('folio', { ascending: false }).limit(1);
    if (error) throw new Error(error.message);

    const folio = Math.max(Number(data?.[0]?.folio || 0) + 1, previous + 1);
    const candidate = row(folio);
    const { error: conflict } = await client.from('polizas').insert(candidate);
    if (!conflict) return { header: candidate, atomic: false };
    if (attempt >= MAX_FOLIO_ATTEMPTS || !isUniqueFolioConflict(conflict)) throw new Error(conflict.message);
    previous = folio;
  }
}

export interface AutoPolizaMovementInsertRow {
  id: string;
  poliza_id: string;
  account_id: string;
  account_code: string;
  account_name: string;
  referencia: string;
  concepto: string;
  cargo: number;
  abono: number;
  cargo_me?: number | null;
  abono_me?: number | null;
  tipo_cambio?: number | null;
  cfdi_uuid: string;
  business_segment_id: string | null;
}

export async function persistAutoPolizaWithClient(params: {
  client: SupabaseClient;
  cfdiId: string;
  cfdi: Pick<CfdiDocument, 'companyId' | 'uuid' | 'tipoComprobante' | 'isForeignNoCfdi'> & { deductiblePct?: number };
  polizaId: string;
  polizaType: PolizaType;
  polizaConcept: string;
  accountingDate: string;
  year: number;
  period: number;
  now: string;
  movementsToInsert: AutoPolizaMovementInsertRow[];
  persistedDeductiblePct: number;
  bankReview?: boolean;
  pilot?: boolean;
}): Promise<Poliza> {
  const {
    client, cfdiId, cfdi, polizaId, polizaType, polizaConcept,
    accountingDate, year, period, now, movementsToInsert, persistedDeductiblePct
  } = params;

  // El RPC heredado redondea porcentajes a enteros. El despacho resuelve por separado.
  const pilot = params.pilot ?? await usesReview(cfdi.companyId);
  const keepReview = cfdi.isForeignNoCfdi && pilot;
  const { header, atomic } = await createAutoPolizaHeader(client, cfdi.companyId, {
    id: polizaId, tipo: polizaType, fecha: accountingDate, ejercicio: year, periodo: period,
    concepto: polizaConcept, cfdiUuid: cfdi.uuid
  }, now, pilot, {
    p_movements: movementsToInsert, p_cfdi_uuids: [cfdi.uuid], p_cfdi_ids: [cfdiId],
    p_deductible_pct: keepReview ? null : persistedDeductiblePct
  });

  if (!atomic) {
    const removePoliza = () => client.from('polizas').delete().eq('id', polizaId).eq('company_id', cfdi.companyId);
    if (movementsToInsert.length > 0) {
      const { error: movErr } = await client.from('poliza_movements').insert(movementsToInsert);
      if (movErr) {
        await removePoliza();
        throw new Error(movErr.message);
      }
    }

    const { data: claimedRows, error: linkErr } = await client
      .from('cfdi_documents')
      .update({
        poliza_id: polizaId,
        ...(!keepReview && cfdi.tipoComprobante !== 'P' ? { deductible_pct: persistedDeductiblePct } : {})
      })
      .eq('id', cfdiId)
      .eq('company_id', cfdi.companyId)
      .is('poliza_id', null)
      .select('id');
    if (linkErr) {
      await removePoliza();
      throw new Error(linkErr.message);
    }
    if (!claimedRows || claimedRows.length === 0) {
      await removePoliza();
      throw new Error('Este CFDI ya fue contabilizado concurrentemente por otra operación.');
    }

    const { error: pcErr } = await client.from('poliza_cfdis').insert({
      id: `pc_${crypto.randomUUID().slice(0, 12)}`,
      company_id: cfdi.companyId,
      poliza_id: polizaId,
      cfdi_uuid: cfdi.uuid
    });
    if (pcErr) {
      await client.from('cfdi_documents').update({ poliza_id: null }).eq('id', cfdiId).eq('company_id', cfdi.companyId).eq('poliza_id', polizaId);
      await removePoliza();
      throw new Error(pcErr.message);
    }
  }

  logCompanyAuditEvent({
    companyId: cfdi.companyId,
    action: 'POLIZA_CREATE',
    entityType: 'poliza',
    entityId: polizaId,
    metadata: { origin: 'ADD_AUTO', cfdiUuid: cfdi.uuid, folio: header.folio, ejercicio: year, periodo: period }
  });

  return mapSupabasePoliza(params.bankReview ? { ...header, review_status: 'BORRADOR' } : header, movementsToInsert);
}
