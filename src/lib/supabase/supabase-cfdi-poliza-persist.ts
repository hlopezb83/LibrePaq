import { usesReview } from '../bank-review';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CfdiDocument, Poliza, PolizaType } from '../../shared/types';
import { logCompanyAuditEvent } from './audit-logger';
import { mapSupabasePoliza } from './supabase-polizas-mappers';

const MAX_FOLIO_CONFLICT_RETRIES = 4;

export function isMissingPolizaRpc(err: { code?: string; message?: string } | null): boolean {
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
  let nextFolio = 1;
  let polizaData: {
    id: string; company_id: string; tipo: PolizaType; folio: number;
    fecha: string; ejercicio: number; periodo: number; concepto: string;
    cfdi_uuid: string; origin: 'ADD_AUTO'; created_at: string;
  } | null = null;
  let usedAtomicRpc = false;

  if (typeof client.rpc === 'function') {
    const { data: rpcData, error: rpcErr } = await client.rpc('upsert_poliza_atomic', {
      p_company_id: cfdi.companyId,
      p_poliza: {
        id: polizaId,
        tipo: polizaType,
        fecha: accountingDate,
        ejercicio: year,
        periodo: period,
        concepto: polizaConcept,
        cfdiUuid: cfdi.uuid,
        origin: 'ADD_AUTO',
        ...(pilot && { reviewStatus: 'BORRADOR' }),
        createdAt: now
      },
      p_movements: movementsToInsert,
      p_cfdi_uuids: [cfdi.uuid],
      p_cfdi_ids: [cfdiId],
      p_deductible_pct: keepReview ? null : persistedDeductiblePct
    });
    if (!rpcErr && rpcData) {
      usedAtomicRpc = true;
      nextFolio = Number((rpcData as { folio?: number }).folio || 1);
      polizaData = {
        id: polizaId,
        company_id: cfdi.companyId,
        tipo: polizaType,
        folio: nextFolio,
        fecha: accountingDate,
        ejercicio: year,
        periodo: period,
        concepto: polizaConcept,
        cfdi_uuid: cfdi.uuid,
        origin: 'ADD_AUTO',
        created_at: now
      };
    } else if (rpcErr && !isMissingPolizaRpc(rpcErr)) {
      throw new Error(rpcErr.message);
    }
  }

  if (!usedAtomicRpc || !polizaData) {
    let prevFolio = 0;
    for (let attempt = 0; attempt < MAX_FOLIO_CONFLICT_RETRIES; attempt++) {
      const { data: maxRows, error: maxErr } = await client
        .from('polizas').select('folio').eq('company_id', cfdi.companyId)
        .eq('tipo', polizaType).eq('ejercicio', year).eq('periodo', period)
        .order('folio', { ascending: false }).limit(1);
      if (maxErr) throw new Error(maxErr.message);

      nextFolio = Math.max(Number(maxRows?.[0]?.folio || 0) + 1, prevFolio + 1);
      const candidate = {
        id: polizaId, company_id: cfdi.companyId, tipo: polizaType, folio: nextFolio,
        fecha: accountingDate, ejercicio: year, periodo: period,
        concepto: polizaConcept, cfdi_uuid: cfdi.uuid, origin: 'ADD_AUTO' as const, ...(pilot && { review_status: 'BORRADOR' }), created_at: now
      };
      const { error: polErr } = await client.from('polizas').insert(candidate);
      if (!polErr) {
        polizaData = candidate;
        break;
      }
      if (isUniqueFolioConflict(polErr) && attempt < MAX_FOLIO_CONFLICT_RETRIES - 1) {
        prevFolio = nextFolio;
        continue;
      }
      throw new Error(polErr.message);
    }

    if (!polizaData) {
      throw new Error('No se pudo asignar un folio único para la póliza automática.');
    }

    if (movementsToInsert.length > 0) {
      const { error: movErr } = await client.from('poliza_movements').insert(movementsToInsert);
      if (movErr) {
        await client.from('polizas').delete().eq('id', polizaId).eq('company_id', cfdi.companyId);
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
      await client.from('polizas').delete().eq('id', polizaId).eq('company_id', cfdi.companyId);
      throw new Error(linkErr.message);
    }
    if (!claimedRows || claimedRows.length === 0) {
      await client.from('polizas').delete().eq('id', polizaId).eq('company_id', cfdi.companyId);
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
      await client.from('polizas').delete().eq('id', polizaId).eq('company_id', cfdi.companyId);
      throw new Error(pcErr.message);
    }
  }

  logCompanyAuditEvent({
    companyId: cfdi.companyId,
    action: 'POLIZA_CREATE',
    entityType: 'poliza',
    entityId: polizaId,
    metadata: { origin: 'ADD_AUTO', cfdiUuid: cfdi.uuid, folio: nextFolio, ejercicio: year, periodo: period }
  });

  return mapSupabasePoliza((pilot || params.bankReview) ? { ...polizaData, review_status: 'BORRADOR' } : polizaData, movementsToInsert);
}
