import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildAutoPolizaPlan,
  type AutoPolizaOverrides
} from '../../shared/engine/auto-poliza.engine';
import {
  buildConcentratedBatchGroups,
  checkCfdi69BBlock,
  getCfdiAccountingDate,
  getCfdiCounterpartyRfc,
  type BatchPreparedCfdiPlan
} from '../../shared/engine/auto-poliza-batch';
import { clampDeductiblePct } from '../../shared/engine/auto-poliza-deductible';
import { isZeroNetCfdi } from '../../shared/engine/auto-poliza-helpers';
import {
  buildRelatedCfdiOverridesFromRows,
  type RelatedCfdiDbRowLike
} from '../../shared/engine/auto-poliza-related';
import {
  assertRelatedCfdiAllowedForPoliza,
  type RelatedCfdiGuardOverrides
} from '../../shared/engine/auto-poliza-related-guard';
import { validateDoubleEntryMovements } from '../../shared/engine/invariants-and-math';
import { parseCalendarDate } from '../../shared/date-utils';
import { MESES_SAT } from '../../shared/sat-constants';
import type { CfdiDocument, Poliza } from '../../shared/types';
import { supabase } from '../supabase';
import { fetchRelatedCfdiOverrides, mapSupabaseCfdi } from './supabase-cfdi-mappers';
import { chunkArray } from './supabase-pagination';
import { assertSupabasePeriodOpen } from './supabase-polizas-mappers';
import {
  normalizeMexicoAccountingDate,
  preloadAutoPolizaBatchContext,
  resolveBatchContextThirdParty,
  runAutoPolizaFromCfdiWithClient,
  type AutoPolizaBatchContext,
  type AutoPolizaClientOptions
} from './supabase-cfdi-poliza';
import { persistConcentratedPolizaGroupWithClient } from './supabase-cfdi-poliza-batch-helpers';
import { stripUndefinedKeys } from './supabase-cfdi-poliza-helpers';

async function fetchSat69BSituacionByRfcs(
  client: SupabaseClient | null,
  rfcs: string[]
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!client || rfcs.length === 0) return result;
  for (const chunk of chunkArray(Array.from(new Set(rfcs)), 150)) {
    try {
      const { data, error } = await client
        .from('sat_efos_69b')
        .select('rfc, situacion')
        .in('rfc', chunk);
      if (error || !data) continue;
      for (const row of data as Array<{ rfc?: string; situacion?: string }>) {
        if (row.rfc && row.situacion) {
          result.set(String(row.rfc).trim().toUpperCase(), String(row.situacion).trim().toUpperCase());
        }
      }
    } catch {
      // ignore if table absent in mocks
    }
  }
  return result;
}

async function prefetchRelatedCfdiOverridesMap(
  client: SupabaseClient | null,
  cfdis: Iterable<CfdiDocument>
): Promise<Map<string, Awaited<ReturnType<typeof fetchRelatedCfdiOverrides>>>> {
  const result = new Map<string, Awaited<ReturnType<typeof fetchRelatedCfdiOverrides>>>();
  if (!client) return result;
  const targetCfdis = Array.from(cfdis).filter((c) => c.tipoComprobante === 'P' || c.tipoComprobante === 'E');
  if (targetCfdis.length === 0) return result;

  const uuidsByCompany = new Map<string, Set<string>>();
  const relUuidsByCfdiId = new Map<string, string[]>();
  for (const cfdi of targetCfdis) {
    const relUuids = Array.from(
      new Set(
        [...(cfdi.relatedDocs?.map((d) => d.idDocumento) ?? []), ...(cfdi.uuidRelacionado ? [cfdi.uuidRelacionado] : [])]
          .map((u) => u.trim())
          .filter(Boolean)
      )
    );
    relUuidsByCfdiId.set(cfdi.id, relUuids);
    if (relUuids.length === 0) continue;
    const set = uuidsByCompany.get(cfdi.companyId) ?? new Set<string>();
    for (const u of relUuids) set.add(u);
    uuidsByCompany.set(cfdi.companyId, set);
  }

  const rowByCompanyUuid = new Map<string, RelatedCfdiDbRowLike>();
  for (const [companyId, uuidSet] of uuidsByCompany.entries()) {
    const lookupKeys = Array.from(new Set(Array.from(uuidSet).flatMap((u) => [u, u.toUpperCase(), u.toLowerCase()])));
    for (const chunk of chunkArray(lookupKeys, 150)) {
      const { data: relRows } = await client
        .from('cfdi_documents')
        .select(
          'uuid, status_sat, moneda, tipo_cambio, metodo_pago, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, concepto_principal, clave_prod_serv, emisor_nombre, uso_cfdi, deductible_pct, xml_raw'
        )
        .eq('company_id', companyId)
        .in('uuid', chunk);
      for (const row of (relRows ?? []) as RelatedCfdiDbRowLike[]) {
        const key = row.uuid ? `${companyId}:${String(row.uuid).trim().toUpperCase()}` : '';
        if (key) rowByCompanyUuid.set(key, row);
      }
    }
  }

  for (const cfdi of targetCfdis) {
    const relUuids = relUuidsByCfdiId.get(cfdi.id) ?? [];
    if (relUuids.length === 0) {
      result.set(cfdi.id, {});
      continue;
    }
    const matchedRows: RelatedCfdiDbRowLike[] = [];
    for (const u of relUuids) {
      const found = rowByCompanyUuid.get(`${cfdi.companyId}:${u.toUpperCase()}`);
      if (found) matchedRows.push(found);
    }
    result.set(cfdi.id, buildRelatedCfdiOverridesFromRows(matchedRows, cfdi.tipoComprobante, relUuids.length));
  }
  return result;
}

/**
 * Ejecuta lote auto-póliza usando un cliente Supabase explícito (permite pruebas unitarias).
 */
export async function runBatchAutoPolizaWithClient(
  client: SupabaseClient | null,
  cfdiIdsRaw: string[],
  options?: AutoPolizaClientOptions,
  onProgress?: (current: number, total: number) => void
): Promise<{
  createdPolizas: Poliza[];
  count: number;
  failedCount: number;
  errors: Array<{ cfdiId: string; uuid?: string; error: string }>;
}> {
  // P2-01: deduplicar IDs para no duplicar partidas ni reclamar dos veces el mismo CFDI.
  const cfdiIds = Array.from(new Set(cfdiIdsRaw.filter(Boolean)));
  const createdPolizas: Poliza[] = [];
  const errors: Array<{ cfdiId: string; uuid?: string; error: string }> = [];
  const uuidById = new Map<string, string>();
  const cfdiById = new Map<string, CfdiDocument>();
  const contextByCompanyId = new Map<string, AutoPolizaBatchContext>();
  const groupingMode = options?.groupingMode ?? 'PER_CFDI';

  if (client && cfdiIds.length > 0) {
    for (const idChunk of chunkArray(cfdiIds, 100)) {
      const { data: metaRows } = await client
        .from('cfdi_documents')
        .select('*')
        .in('id', idChunk);
      for (const r of (metaRows || []) as Array<Record<string, unknown>>) {
        const mapped = mapSupabaseCfdi(r);
        cfdiById.set(mapped.id, mapped);
        if (mapped.uuid) uuidById.set(mapped.id, mapped.uuid);
      }
    }

    const uniqueCompanyIds = Array.from(new Set(Array.from(cfdiById.values()).map((c) => c.companyId)));
    for (const cid of uniqueCompanyIds) {
      contextByCompanyId.set(cid, await preloadAutoPolizaBatchContext(cid, client));
    }
  }

  const allRfcs = Array.from(cfdiById.values())
    .filter((c) => c.direction !== 'EMITIDO')
    .map((c) => getCfdiCounterpartyRfc(c))
    .filter(Boolean);
  // 69-B: siempre se consulta el padrón (DEFINITIVO bloquea incluso con allowEfos69B).
  const [sat69bMap, relatedCfdiOverrides] = await Promise.all([
    fetchSat69BSituacionByRfcs(client, allRfcs),
    prefetchRelatedCfdiOverridesMap(client, cfdiById.values())
  ]);
  for (const ctx of contextByCompanyId.values()) {
    ctx.prefetchedCfdisById = cfdiById;
    ctx.sat69bByRfc = sat69bMap;
    ctx.relatedCfdiOverrides = relatedCfdiOverrides;
  }
  const efosOptions = { allowEfos69B: options?.allowEfos69B === true };

  if (groupingMode === 'PER_CFDI') {
    for (let i = 0; i < cfdiIds.length; i++) {
      const id = cfdiIds[i]!;
      try {
        const doc = cfdiById.get(id);
        const batchCtx = doc ? contextByCompanyId.get(doc.companyId) : undefined;
        if (doc) {
          const rfc = getCfdiCounterpartyRfc(doc);
          const tp = resolveBatchContextThirdParty(batchCtx, doc);
          const efos = checkCfdi69BBlock(doc, tp?.estatus69B, sat69bMap.get(rfc), efosOptions);
          if (efos.isBlocked) throw new Error(efos.reason);
        }
        if (!client) throw new Error('Supabase no disponible');
        createdPolizas.push(await runAutoPolizaFromCfdiWithClient(client, id, options, batchCtx));
      } catch (e) {
        errors.push({ cfdiId: id, uuid: uuidById.get(id), error: e instanceof Error ? e.message : String(e) });
      }
      onProgress?.(i + 1, cfdiIds.length);
    }
    return { createdPolizas, count: createdPolizas.length, failedCount: errors.length, errors };
  }

  if (!client) return { createdPolizas, count: 0, failedCount: 0, errors };

  const cleanOptions = stripUndefinedKeys(options as AutoPolizaOverrides);
  const preparedByCompany = new Map<string, BatchPreparedCfdiPlan[]>();
  const effectiveDedByCfdiId = new Map<string, number>();

  for (let i = 0; i < cfdiIds.length; i++) {
    const id = cfdiIds[i]!;
    const cfdi = cfdiById.get(id);
    if (!cfdi) {
      errors.push({ cfdiId: id, error: 'CFDI no encontrado en el ADD' });
      continue;
    }
    try {
      if (cfdi.polizaId) throw new Error('Este CFDI ya tiene una póliza contable asociada');
      if (cfdi.tipoComprobante === 'T') throw new Error('Los comprobantes de Traslado (T) no generan póliza');
      if (cfdi.statusSat === 'CANCELADO') throw new Error('No se pueden contabilizar comprobantes cancelados ante el SAT');
      if (isZeroNetCfdi(cfdi)) throw new Error('Los comprobantes en $0.00 no generan póliza');

      const batchCtx = contextByCompanyId.get(cfdi.companyId);
      const rfc = getCfdiCounterpartyRfc(cfdi);
      const tp = resolveBatchContextThirdParty(batchCtx, cfdi);
      const efos = checkCfdi69BBlock(cfdi, tp?.estatus69B, sat69bMap.get(rfc), efosOptions);
      if (efos.isBlocked) throw new Error(efos.reason);
      const accounts = batchCtx?.accounts ?? [];
      const relatedOverrides = relatedCfdiOverrides.has(cfdi.id)
        ? relatedCfdiOverrides.get(cfdi.id)!
        : await fetchRelatedCfdiOverrides(client, cfdi);
      assertRelatedCfdiAllowedForPoliza(
        cfdi,
        relatedOverrides as RelatedCfdiGuardOverrides,
        { allowOverAppliedCredit: options?.allowOverAppliedCredit === true }
      );
      const plan = buildAutoPolizaPlan(cfdi, accounts, {
        ...relatedOverrides,
        ...cleanOptions,
        rules: batchCtx?.rules ?? [],
        thirdParty: tp
      });
      if (!plan.isBalanced) {
        if (plan.movements.length === 0 || (plan.totalCargo === 0 && plan.totalAbono === 0)) {
          throw new Error(`El comprobante ${cfdi.uuid} tiene importe neto de $0.00 y no genera póliza contable.`);
        }
        throw new Error(`Póliza descuadrada para ${cfdi.uuid}`);
      }
      validateDoubleEntryMovements(plan.movements, new Map(accounts.map((a) => [a.id, a])));

      const accountingDate = normalizeMexicoAccountingDate(getCfdiAccountingDate(cfdi));
      const { year, month: period } = parseCalendarDate(accountingDate);
      const lockKey = `${year}-${period}`;
      if (batchCtx?.periodLocks?.has(lockKey)) {
        if (batchCtx.periodLocks.get(lockKey)) {
          const mesNombre = MESES_SAT.find((m) => m.periodo === period)?.nombre || `Periodo ${period}`;
          throw new Error(`El periodo contable ${mesNombre} ${year} está CERRADO con candado fiscal.`);
        }
      } else {
        await assertSupabasePeriodOpen(cfdi.companyId, year, period, client);
      }

      if (cfdi.tipoComprobante === 'I' || cfdi.tipoComprobante === 'E') {
        const isGastoSinCfdi = Boolean(
          cfdi.isForeignNoCfdi && cfdi.emisorRfc.trim().toUpperCase() === 'XAXX010101000'
        );
        effectiveDedByCfdiId.set(
          cfdi.id,
          clampDeductiblePct(
            options?.deductiblePct ??
              (isGastoSinCfdi
                ? cfdi.deductiblePct ?? 0
                : relatedOverrides.deductiblePct ?? plan.matchedRule?.deductiblePct ?? cfdi.deductiblePct)
          )
        );
      }

      const list = preparedByCompany.get(cfdi.companyId) ?? [];
      list.push({ cfdi, plan, accountingDate, year, period, counterpartyRfc: rfc });
      preparedByCompany.set(cfdi.companyId, list);
    } catch (e) {
      errors.push({ cfdiId: id, uuid: cfdi.uuid, error: e instanceof Error ? e.message : String(e) });
    }
  }

  let processedCount = errors.length;
  for (const [companyId, items] of preparedByCompany.entries()) {
    const groups = buildConcentratedBatchGroups(items, groupingMode);
    for (const grp of groups) {
      try {
        const pol = await persistConcentratedPolizaGroupWithClient({
          client,
          companyId,
          grp,
          groupingMode,
          effectiveDedByCfdiId,
          businessSegmentId: options?.businessSegmentId
        });
        createdPolizas.push(pol);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        for (const cid of grp.cfdiIds) {
          errors.push({ cfdiId: cid, uuid: uuidById.get(cid), error: msg });
        }
      }
      processedCount += grp.cfdiIds.length;
      onProgress?.(Math.min(cfdiIds.length, processedCount), cfdiIds.length);
    }
  }

  return { createdPolizas, count: createdPolizas.length, failedCount: errors.length, errors };
}

/**
 * Contabiliza un lote de CFDIs en modo individual (1 póliza/CFDI) o concentrado
 * (por día, por RFC o nómina), validando Art. 69-B EFOS y preservando todos los UUIDs
 * en `poliza_cfdis` y por partida.
 */
export async function runSupabaseBatchAutoPoliza(
  cfdiIds: string[],
  options?: AutoPolizaClientOptions,
  onProgress?: (current: number, total: number) => void
): Promise<{
  createdPolizas: Poliza[];
  count: number;
  failedCount: number;
  errors: Array<{ cfdiId: string; uuid?: string; error: string }>;
}> {
  return runBatchAutoPolizaWithClient(supabase, cfdiIds, options, onProgress);
}
