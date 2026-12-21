import { lockedPeriods, queryRows, rowId } from '../_shared/query-rows.ts';
import { resolveCfdiPaymentDate } from '../_shared/cfdi-payment-date.ts';
import type { SupabaseClient } from './sat-client.ts';

/**
 * Guardas de ingesta SAT (Ronda 16 / P0-03).
 * La ingesta corre con service_role (omite RLS y triggers de cliente), por lo que debe
 * respetar explícitamente candados de periodo y cupo mensual de CFDIs del despacho.
 */

export interface IngestCandidate {
  fecha?: string | null;
  xml_raw?: string | null;
  fecha_pago?: string | null;
  tipo_comprobante?: string | null;
}

export interface IngestGuardResult<T> {
  allowed: T[];
  skippedLocked: number;
  skippedQuota: number;
}

const CDMX_UTC_OFFSET = '-06:00';
const CDMX_DATE_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Mexico_City',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

/** Mes efectivo (ejercicio, periodo) tomando la fecha en America/Mexico_City igual que enforce_period_lock(). */
export function effectivePeriodFromFecha(fecha?: string | null): { ejercicio: number; periodo: number } | null {
  const raw = String(fecha || '').trim();
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  const isUtcMidnight =
    d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
  const ymd = isUtcMidnight ? d.toISOString().slice(0, 10) : CDMX_DATE_FORMAT.format(d);
  const ejercicio = Number(ymd.slice(0, 4));
  const periodo = Number(ymd.slice(5, 7));
  if (!Number.isFinite(ejercicio) || periodo < 1 || periodo > 12) return null;
  return { ejercicio, periodo };
}

/** Mes efectivo del CFDI replicando enforce_period_lock(): P/N usan fecha_pago ?? fecha en CDMX. */
export function resolveEffectivePeriod(candidate: IngestCandidate): { ejercicio: number; periodo: number } | null {
  const tipo = String(candidate.tipo_comprobante || '').trim().toUpperCase();
  const pago = resolveCfdiPaymentDate(candidate) ?? '';
  if ((tipo === 'P' || tipo === 'N') && /^\d{4}-\d{2}-\d{2}/.test(pago)) {
    const ejercicio = Number(pago.slice(0, 4));
    const periodo = Number(pago.slice(5, 7));
    if (Number.isFinite(ejercicio) && periodo >= 1 && periodo <= 12) {
      return { ejercicio, periodo };
    }
  }
  return effectivePeriodFromFecha(candidate.fecha);
}

export function cdmxMonthStartIso(now: Date = new Date()): string {
  const ym = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit'
  }).format(now);
  const [year, month] = ym.split('-');
  return `${year}-${month}-01T00:00:00${CDMX_UTC_OFFSET}`;
}

async function loadLockedPeriods(supabase: SupabaseClient, companyId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('period_locks')
    .select('ejercicio, periodo')
    .eq('company_id', companyId)
    .eq('is_locked', true);
  if (error) throw new Error(`No se pudo verificar los candados de periodo: ${error.message}`);
  const locked = new Set<string>();
  for (const row of lockedPeriods(data)) {
    locked.add(`${Number(row.ejercicio)}-${Number(row.periodo)}`);
  }
  return locked;
}

async function resolveRemainingQuota(supabase: SupabaseClient, companyId: string): Promise<number | null> {
  const { data: company, error: companyError } = await supabase
    .from('companies')
    .select('organization_id')
    .eq('id', companyId)
    .maybeSingle<{ organization_id?: string | null }>();
  if (companyError) throw Error('No se pudo verificar la organización de la empresa.');
  const orgId = String(company?.organization_id || '').trim();
  if (!orgId) return null;

  const { data: quota, error: quotaError } = await supabase
    .from('workspace_quotas')
    .select('max_cfdis_per_month')
    .eq('workspace_id', orgId)
    .maybeSingle<{ max_cfdis_per_month?: number | string | null }>();
  if (quotaError) throw Error('No se pudo verificar la cuota mensual de CFDI.');
  const max = Number(quota?.max_cfdis_per_month);
  if (!quota || !Number.isFinite(max) || max < 0) return null;

  const { data: orgCompanies, error: orgError } = await supabase.from('companies').select('id').eq('organization_id', orgId);
  if (orgError) throw Error('No se pudieron comprobar las empresas de la organización.');
  const companyIds = queryRows(orgCompanies).map(c => rowId(c.id));
  if (!companyIds.includes(companyId)) companyIds.push(companyId);

  const { count, error } = await supabase
    .from('cfdi_documents')
    .select('id', { count: 'exact', head: true })
    .in('company_id', companyIds)
    .gte('created_at', cdmxMonthStartIso());
  if (error) throw new Error(`No se pudo verificar el cupo mensual de CFDIs: ${error.message}`);
  if (count == null) throw Error('No se pudo obtener el número de CFDI del mes.');
  return Math.max(0, Math.trunc(max) - count);
}

/** Descarta CFDIs en periodos cerrados y trunca al cupo mensual restante del workspace. */
export async function applyIngestGuards<T extends IngestCandidate>(
  supabase: SupabaseClient,
  companyId: string,
  candidates: T[]
): Promise<IngestGuardResult<T>> {
  if (candidates.length === 0) return { allowed: [], skippedLocked: 0, skippedQuota: 0 };

  const locked = await loadLockedPeriods(supabase, companyId);
  const unlocked: T[] = [];
  let skippedLocked = 0;
  for (const item of candidates) {
    const period = resolveEffectivePeriod(item);
    if (period && locked.has(`${period.ejercicio}-${period.periodo}`)) {
      skippedLocked += 1;
      continue;
    }
    unlocked.push(item);
  }
  if (unlocked.length === 0) return { allowed: [], skippedLocked, skippedQuota: 0 };

  const remaining = await resolveRemainingQuota(supabase, companyId);
  if (remaining === null || unlocked.length <= remaining) {
    return { allowed: unlocked, skippedLocked, skippedQuota: 0 };
  }
  return {
    allowed: unlocked.slice(0, remaining),
    skippedLocked,
    skippedQuota: unlocked.length - remaining
  };
}
