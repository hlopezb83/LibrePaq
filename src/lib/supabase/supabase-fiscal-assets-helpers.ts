import { thirdPartyPercentage } from '../../shared/third-party-percentage';
import { assertOperationalExercise } from '../rebuild-protection';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import { logCompanyAuditEvent } from './audit-logger';
import type { CustomInpcEntry, PeriodLock } from '../../shared/types';
import { type ThirdPartyWithBackupAliases, mapSupabaseThirdParty } from './supabase-assets-mappers';
export { type ThirdPartyWithBackupAliases, mapSupabaseThirdParty, mapSupabaseFixedAsset } from './supabase-assets-mappers';

export async function fetchSupabaseCustomInpcEntries(companyId: string): Promise<CustomInpcEntry[]> {
  if (!supabase) return [];
  const { data } = await supabase
    .from('custom_inpc_entries')
    .select('company_id, year, month, inpc_value, source')
    .eq('company_id', companyId);
  return (data ?? []).map((r: Record<string, unknown>) => ({
    companyId: String(r.company_id),
    year: Number(r.year),
    month: Number(r.month),
    inpcValue: Number(r.inpc_value),
    source: r.source ? String(r.source) : 'MANUAL'
  }));
}

export async function saveThirdPartyWithClient(
  client: SupabaseClient,
  payload: Omit<ThirdPartyWithBackupAliases, 'id' | 'updatedAt'> & { id?: string | null }
): Promise<ThirdPartyWithBackupAliases> {
  const cleanRfc = payload.rfc.trim().toUpperCase();
  const cleanNombre = payload.nombre.trim();
  const cleanIdFiscal = payload.idFiscal?.trim() || null;
  const isForeign = payload.tipoTerceroDiot === '05';

  let existingId: string | undefined;
  const requestedId = payload.id?.trim();
  if (requestedId) {
    const { data: byIdRows, error: byIdErr } = await client
      .from('third_parties')
      .select('id')
      .eq('company_id', payload.companyId)
      .eq('id', requestedId)
      .limit(1);
    if (byIdErr) throw new Error(byIdErr.message);
    existingId = (byIdRows?.[0] as { id?: string } | undefined)?.id;
  }

  if (!existingId) {
    let lookup = client
      .from('third_parties')
      .select('id')
      .eq('company_id', payload.companyId)
      .eq('rfc', cleanRfc);
    if (isForeign) {
      lookup = lookup.eq('tipo_tercero_diot', '05').eq('nombre', cleanNombre);
      lookup = cleanIdFiscal
        ? lookup.eq('id_fiscal', cleanIdFiscal)
        : lookup.or('id_fiscal.is.null,id_fiscal.eq.');
    } else {
      lookup = lookup.neq('tipo_tercero_diot', '05');
    }
    const { data: existingRows, error: lookupErr } = await lookup.limit(1);
    if (lookupErr) throw new Error(lookupErr.message);
    existingId = (existingRows?.[0] as { id?: string } | undefined)?.id;
  }

  const id = existingId
    ? String(existingId)
    : isForeign
      ? `tp_${payload.companyId}_${cleanRfc}_${crypto.randomUUID().slice(0, 6)}`
      : `tp_${payload.companyId}_${cleanRfc}`;
  const now = new Date().toISOString();
  const resolvedEstatus69B = payload.estatus69B || payload.estatus69b || 'LIMPIO';
  const resolvedDeductiblePct = thirdPartyPercentage(payload.deductiblePct);
  const resolvedRegion = payload.regionFronteriza === 'SUR' ? 'SUR' : 'NORTE';
  const rawArt5 = payload.art5IvaClassification ? String(payload.art5IvaClassification).trim().toUpperCase() : '';
  const resolvedArt5 =
    rawArt5 === 'GRAVADO' || rawArt5 === 'EXENTO' || rawArt5 === 'MIXTO' ? rawArt5 : null;

  const baseRowPayload = {
    id,
    company_id: payload.companyId,
    rfc: cleanRfc,
    nombre: cleanNombre,
    rol: payload.rol,
    cuenta_operacion_code: payload.cuentaOperacionCode,
    cuenta_contrapartida_code: payload.cuentaContrapartidaCode,
    tipo_tercero_diot: payload.tipoTerceroDiot,
    tipo_operacion_diot: payload.tipoOperacionDiot,
    tasa_iva_default: payload.tasaIvaDefault,
    region_fronteriza: resolvedRegion,
    deductible_pct: resolvedDeductiblePct,
    estatus_69b: resolvedEstatus69B,
    id_fiscal: cleanIdFiscal,
    pais: payload.pais?.trim().toUpperCase() || null,
    jurisdiccion_fiscal:
      payload.pais?.trim().toUpperCase() === 'ZZZ'
        ? (payload.jurisdiccionFiscal?.trim() || null)
        : null,
    updated_at: now
  };
  const rowPayload =
    payload.art5IvaClassification !== undefined
      ? { ...baseRowPayload, art5_iva_classification: resolvedArt5 }
      : baseRowPayload;

  let { data, error } = existingId
    ? await client.from('third_parties').update(rowPayload).eq('id', id).select().single()
    : await client.from('third_parties').insert(rowPayload).select().single();
  if (error && payload.art5IvaClassification !== undefined && /art5_iva_classification/i.test(error.message)) {
    ({ data, error } = existingId
      ? await client.from('third_parties').update(baseRowPayload).eq('id', id).select().single()
      : await client.from('third_parties').insert(baseRowPayload).select().single());
  }

  if (error) throw new Error(error.message);
  return mapSupabaseThirdParty(data as Record<string, unknown>);
}

export async function fetchPeriodLockRecord(
  companyId: string,
  year?: number,
  period?: number
): Promise<PeriodLock> {
  const currentYear = year || 2026;
  const currentPeriod = period || 10;
  const unlocked = { companyId, ejercicio: currentYear, periodo: currentPeriod, isLocked: false, lockedAt: null, notes: '' };
  if (!supabase) return unlocked;
  const { data } = await supabase
    .from('period_locks')
    .select('*')
    .eq('company_id', companyId)
    .eq('ejercicio', currentYear)
    .eq('periodo', currentPeriod)
    .maybeSingle();
  if (!data) return unlocked;
  return {
    companyId: String(data.company_id || companyId),
    ejercicio: Number(data.ejercicio || currentYear),
    periodo: Number(data.periodo || currentPeriod),
    isLocked: Boolean(data.is_locked),
    lockedAt: data.locked_at ? String(data.locked_at) : null,
    notes: data.notes ? String(data.notes) : ''
  };
}

export async function upsertPeriodLockRecord(payload: {
  companyId: string;
  ejercicio: number;
  periodo: number;
  isLocked: boolean;
  notes?: string;
}): Promise<PeriodLock> {
  if (!supabase) throw new Error('Supabase no disponible');
  await assertOperationalExercise(payload.companyId,payload.ejercicio);
  if (payload.isLocked) {
    const { data: pending, error: checkError } = await supabase.rpc('sat_prepare_close', {
      p_company: payload.companyId, p_year: payload.ejercicio, p_month: payload.periodo
    });
    if (checkError) throw new Error(checkError.message);
    if (pending == null || !Number.isSafeInteger(pending) || pending < 0) {
      throw new Error('El SAT no confirmó el resultado de la revisión. Reintenta el cierre.');
    }
    if (pending > 0) {
      throw new Error(`Hay ${pending} CFDI en revisión ante el SAT. Espera la verificación y vuelve a intentar el cierre.`);
    }
  }
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from('period_locks')
    .upsert(
      {
        company_id: payload.companyId,
        ejercicio: payload.ejercicio,
        periodo: payload.periodo,
        is_locked: payload.isLocked,
        locked_at: payload.isLocked ? now : null,
        notes: payload.notes || ''
      },
      { onConflict: 'company_id,ejercicio,periodo' }
    )
    .select()
    .single();
  if (error) throw new Error(error.message);
  logCompanyAuditEvent({
    companyId: payload.companyId,
    action: payload.isLocked ? 'PERIOD_LOCK' : 'PERIOD_UNLOCK',
    entityType: 'period_lock',
    entityId: `${payload.ejercicio}-${payload.periodo}`,
    metadata: { ejercicio: payload.ejercicio, periodo: payload.periodo }
  });
  return {
    companyId: String(data.company_id),
    ejercicio: Number(data.ejercicio),
    periodo: Number(data.periodo),
    isLocked: Boolean(data.is_locked),
    lockedAt: data.locked_at ? String(data.locked_at) : null,
    notes: data.notes ? String(data.notes) : ''
  };
}
