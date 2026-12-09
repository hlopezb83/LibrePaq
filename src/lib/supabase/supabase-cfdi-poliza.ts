import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import { buildAutoPolizaPlan } from '../../shared/engine/auto-poliza.engine';
import { checkCfdi69BBlock } from '../../shared/engine/auto-poliza-batch';
import { clampDeductiblePct } from '../../shared/engine/auto-poliza-deductible';
import { isZeroNetCfdi } from '../../shared/engine/auto-poliza-helpers';
import {
  assertRelatedCfdiAllowedForPoliza,
  type RelatedCfdiGuardOverrides
} from '../../shared/engine/auto-poliza-related-guard';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import { validateDoubleEntryMovements } from '../../shared/engine/invariants-and-math';
import { getTodayLocalIso, parseCalendarDate } from '../../shared/date-utils';
import { MESES_SAT } from '../../shared/sat-constants';
import type { AccountWithBalance, CfdiDocument, Efos69BStatus, Poliza, ThirdPartyRecord } from '../../shared/types';
import type { AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import { supabaseAccountingRules } from './supabase-accounting-rules';
import { fetchRelatedCfdiOverrides, mapSupabaseCfdi } from './supabase-cfdi-mappers';
import {
  fetchCompanyAccountsForPoliza,
  fetchSat69BSituacionByRfcWithClient,
  fetchThirdPartyForCfdiWithClient,
  mapThirdPartyRowToEntry,
  resolveThirdPartyFromCandidates,
  stripUndefinedKeys,
  type ThirdPartyBatchEntry
} from './supabase-cfdi-poliza-helpers';
import { fetchAllRows } from './supabase-pagination';
import { assertSupabasePeriodOpen } from './supabase-polizas-mappers';
import {
  isMissingPolizaRpc,
  isUniqueFolioConflict,
  persistAutoPolizaWithClient
} from './supabase-cfdi-poliza-persist';

export { isMissingPolizaRpc, isUniqueFolioConflict };

export interface AutoPolizaClientOptions {
  operationAccountCode?: string;
  counterAccountCode?: string;
  deductiblePct?: number;
  allowEfos69B?: boolean;
  allowOverAppliedCredit?: boolean;
  groupingMode?: BatchPolizaGroupingMode;
  businessSegmentId?: string | null;
}

export function normalizeMexicoAccountingDate(rawDate: string | null | undefined): string {
  const clean = (rawDate ?? '').trim();
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(clean)) {
    const parsed = new Date(clean);
    if (!Number.isNaN(parsed.getTime())) return getTodayLocalIso(parsed);
  }
  return parseCalendarDate(clean).isoDate;
}

export interface AutoPolizaBatchContext {
  accounts?: AccountWithBalance[];
  rules?: AccountingRuleRecord[];
  thirdParties?: Map<
    string,
    {
      rol?: ThirdPartyRecord['rol'];
      cuentaOperacionCode: string;
      cuentaContrapartidaCode: string;
      estatus69B?: Efos69BStatus;
    }
  >;
  thirdPartiesByRfc?: Map<string, ThirdPartyBatchEntry[]>;
  periodLocks?: Map<string, boolean>;
  prefetchedCfdisById?: Map<string, CfdiDocument>;
  sat69bByRfc?: Map<string, string | null>;
  relatedCfdiOverrides?: Map<string, Awaited<ReturnType<typeof fetchRelatedCfdiOverrides>>>;
}

export function resolveBatchContextThirdParty(
  batchContext: AutoPolizaBatchContext | undefined,
  cfdi: Pick<CfdiDocument, 'direction' | 'emisorRfc' | 'receptorRfc' | 'emisorNombre' | 'receptorNombre'>
): ThirdPartyBatchEntry | null {
  if (!batchContext) return null;
  const rfc = (cfdi.direction === 'EMITIDO' ? cfdi.receptorRfc : cfdi.emisorRfc).trim().toUpperCase();
  if (!rfc) return null;
  const list = batchContext.thirdPartiesByRfc?.get(rfc);
  if (list && list.length > 0) {
    return resolveThirdPartyFromCandidates(list, cfdi);
  }
  return batchContext.thirdParties?.get(rfc) ?? null;
}

/**
 * Precarga catálogos (cuentas, reglas, terceros y candados) una sola vez
 * para evitar refetches por cada CFDI durante contabilización masiva.
 */
export async function preloadAutoPolizaBatchContext(
  companyId: string,
  clientOverride?: SupabaseClient
): Promise<AutoPolizaBatchContext> {
  const client = clientOverride ?? supabase;
  if (!client || !companyId) return {};

  const [accounts, rules, tpRows, lockRes] = await Promise.all([
    fetchCompanyAccountsForPoliza(companyId, clientOverride),
    supabaseAccountingRules.listAccountingRules(companyId, clientOverride),
    fetchAllRows(async (from, to) =>
      client
        .from('third_parties')
        .select('rfc, nombre, id_fiscal, rol, cuenta_operacion_code, cuenta_contrapartida_code, estatus_69b')
        .eq('company_id', companyId)
        .order('rfc', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to)
    ),
    client
      .from('period_locks')
      .select('ejercicio, periodo, is_locked')
      .eq('company_id', companyId)
  ]);

  const thirdParties: NonNullable<AutoPolizaBatchContext['thirdParties']> = new Map();
  const thirdPartiesByRfc = new Map<string, ThirdPartyBatchEntry[]>();
  for (const row of tpRows as Array<Parameters<typeof mapThirdPartyRowToEntry>[0]>) {
    const rfc = String(row.rfc || '').trim().toUpperCase();
    if (!rfc) continue;
    const entry = mapThirdPartyRowToEntry(row);
    const list = thirdPartiesByRfc.get(rfc) ?? [];
    list.push(entry);
    thirdPartiesByRfc.set(rfc, list);
    if (rfc !== 'XEXX010101000' || list.length === 1) {
      thirdParties.set(rfc, entry);
    }
  }

  const periodLocks = new Map<string, boolean>();
  for (const l of (lockRes.data || []) as Array<{ ejercicio: number; periodo: number; is_locked?: boolean }>) {
    periodLocks.set(`${l.ejercicio}-${l.periodo}`, Boolean(l.is_locked));
  }

  return { accounts, rules, thirdParties, thirdPartiesByRfc, periodLocks };
}

/**
 * Ejecuta la auto-póliza CFDI sobre un cliente Supabase explícito (útil para tests unitarios e inyección).
 */
export async function runAutoPolizaFromCfdiWithClient(
  client: SupabaseClient,
  cfdiId: string,
  options?: AutoPolizaClientOptions,
  batchContext?: AutoPolizaBatchContext
): Promise<Poliza> {
  let cfdi = batchContext?.prefetchedCfdisById?.get(cfdiId);
  if (!cfdi) {
    const { data: cfdiRow, error: cfdiErr } = await client
      .from('cfdi_documents')
      .select('*')
      .eq('id', cfdiId)
      .single();

    if (cfdiErr || !cfdiRow) throw new Error('CFDI no encontrado en el ADD');
    cfdi = mapSupabaseCfdi(cfdiRow);
  }
  if (cfdi.polizaId) throw new Error('Este CFDI ya tiene una póliza contable asociada');
  if (cfdi.tipoComprobante === 'T') {
    throw new Error('Los comprobantes de Traslado (T) no generan póliza contable');
  }
  if (cfdi.statusSat === 'CANCELADO') {
    throw new Error('No se pueden contabilizar comprobantes cancelados ante el SAT');
  }
  if (isZeroNetCfdi(cfdi)) {
    throw new Error('Los comprobantes en $0.00 no generan póliza contable');
  }

  const counterpartRfc = (cfdi.direction === 'EMITIDO' ? cfdi.receptorRfc : cfdi.emisorRfc).trim().toUpperCase();
  const hasPreloadedTp =
    batchContext?.thirdParties !== undefined || batchContext?.thirdPartiesByRfc !== undefined;
  const hasPreloaded69B = batchContext?.sat69bByRfc !== undefined;

  const [tpFetched, db69BSit, rules, accounts] = await Promise.all([
    hasPreloadedTp
      ? Promise.resolve(resolveBatchContextThirdParty(batchContext, cfdi))
      : fetchThirdPartyForCfdiWithClient(client, cfdi),
    cfdi.direction === 'EMITIDO'
      ? Promise.resolve(null)
      : hasPreloaded69B
        ? Promise.resolve(batchContext.sat69bByRfc?.get(counterpartRfc) ?? null)
        : fetchSat69BSituacionByRfcWithClient(client, counterpartRfc),
    batchContext?.rules !== undefined
      ? Promise.resolve(batchContext.rules)
      : supabaseAccountingRules.listAccountingRules(cfdi.companyId, client),
    batchContext?.accounts !== undefined
      ? Promise.resolve(batchContext.accounts)
      : fetchCompanyAccountsForPoliza(cfdi.companyId, client)
  ]);

  // 69-B: DEFINITIVO siempre bloquea; PRESUNTO solo con allowEfos69B; EMITIDO nunca.
  const efos = checkCfdi69BBlock(cfdi, tpFetched?.estatus69B, db69BSit, {
    allowEfos69B: options?.allowEfos69B === true
  });
  if (efos.isBlocked) {
    throw new Error(efos.reason);
  }

  const relatedOverrides = batchContext?.relatedCfdiOverrides?.has(cfdi.id)
    ? batchContext.relatedCfdiOverrides.get(cfdi.id)!
    : await fetchRelatedCfdiOverrides(client, cfdi);
  assertRelatedCfdiAllowedForPoliza(
    cfdi,
    relatedOverrides as RelatedCfdiGuardOverrides,
    { allowOverAppliedCredit: options?.allowOverAppliedCredit === true }
  );
  const cleanOptions = stripUndefinedKeys(options);

  const plan = buildAutoPolizaPlan(cfdi, accounts, {
    ...relatedOverrides,
    ...cleanOptions,
    rules,
    thirdParty: tpFetched
  });

  if (!plan.isBalanced) {
    if (plan.movements.length === 0 || (plan.totalCargo === 0 && plan.totalAbono === 0)) {
      throw new Error(`El comprobante ${cfdi.uuid} tiene importe neto de $0.00 y no genera póliza contable.`);
    }
    throw new Error(
      `Póliza automática descuadrada para el CFDI ${cfdi.uuid}: Cargos ($${plan.totalCargo.toFixed(2)}) ≠ Abonos ($${plan.totalAbono.toFixed(2)}).`
    );
  }
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  validateDoubleEntryMovements(plan.movements, accMap);

  const rawAccountingDate =
    (cfdi.tipoComprobante === 'P' || cfdi.tipoComprobante === 'N') && cfdi.fechaPago
      ? cfdi.fechaPago
      : cfdi.fecha;
  const accountingDate = normalizeMexicoAccountingDate(rawAccountingDate);
  const { year, month: period } = parseCalendarDate(accountingDate);
  const lockKey = `${year}-${period}`;
  if (batchContext?.periodLocks?.has(lockKey)) {
    if (batchContext.periodLocks.get(lockKey)) {
      const mesNombre = MESES_SAT.find((m) => m.periodo === period)?.nombre || `Periodo ${period}`;
      throw new Error(
        `El periodo contable ${mesNombre} ${year} está CERRADO con candado fiscal. Ábrelo primero si necesitas registrar, editar o eliminar pólizas.`
      );
    }
  } else {
    await assertSupabasePeriodOpen(cfdi.companyId, year, period, client);
  }

  const polizaId = `pol_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const segmentId = options?.businessSegmentId?.trim() || null;
  const movementsToInsert = plan.movements.map((m, idx) => ({
    id: `mov_${polizaId}_${idx + 1}`,
    poliza_id: polizaId,
    account_id: m.accountId,
    account_code: m.accountCode,
    account_name: m.accountName,
    referencia: m.referencia || '',
    concepto: m.concepto || plan.polizaConcept,
    cargo: Number(m.cargo || 0),
    abono: Number(m.abono || 0),
    ...(m.cargoMe !== undefined ? { cargo_me: m.cargoMe } : {}),
    ...(m.abonoMe !== undefined ? { abono_me: m.abonoMe } : {}),
    ...(m.tipoCambio !== undefined ? { tipo_cambio: m.tipoCambio } : {}),
    cfdi_uuid: cfdi.uuid,
    business_segment_id: segmentId
  }));

  const isGastoSinCfdi = Boolean(
    cfdi.isForeignNoCfdi && cfdi.emisorRfc.trim().toUpperCase() === 'XAXX010101000'
  );
  const persistedDeductiblePct = clampDeductiblePct(
    options?.deductiblePct ??
      (isGastoSinCfdi
        ? cfdi.deductiblePct ?? 0
        : relatedOverrides.deductiblePct ?? plan.matchedRule?.deductiblePct ?? cfdi.deductiblePct)
  );

  return persistAutoPolizaWithClient({
    client,
    cfdiId,
    cfdi,
    polizaId,
    polizaType: plan.polizaType,
    polizaConcept: plan.polizaConcept,
    accountingDate,
    year,
    period,
    now,
    movementsToInsert,
    persistedDeductiblePct
  });
}

/** Genera y persiste en Supabase una póliza contable automática a partir de un CFDI. */
export async function runSupabaseAutoPolizaFromCfdi(
  cfdiId: string, options?: AutoPolizaClientOptions, batchContext?: AutoPolizaBatchContext
): Promise<Poliza> {
  if (!supabase) throw new Error('Supabase no disponible');
  return runAutoPolizaFromCfdiWithClient(supabase, cfdiId, options, batchContext);
}
