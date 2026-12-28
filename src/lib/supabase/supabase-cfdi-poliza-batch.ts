import { bankRegistryEnabled } from '../../shared/bank-registry';
import { buildAddPosting } from '../../shared/engine/add-posting';
import type { SupabaseClient } from '@supabase/supabase-js';
import { type AutoPolizaOverrides } from '../../shared/engine/auto-poliza.engine';
import { buildConcentratedBatchGroups, checkCfdi69BBlock, getCfdiAccountingDate, getCfdiCounterpartyRfc, type BatchPreparedCfdiPlan } from '../../shared/engine/auto-poliza-batch';
import { clampDeductiblePct } from '../../shared/engine/auto-poliza-deductible';
import { isZeroNetCfdi } from '../../shared/engine/auto-poliza-helpers';
import { assertRelatedCfdiAllowedForPoliza, type RelatedCfdiGuardOverrides } from '../../shared/engine/auto-poliza-related-guard';
import { validateDoubleEntryMovements } from '../../shared/engine/invariants-and-math';
import { parseCalendarDate } from '../../shared/date-utils';
import { MESES_SAT } from '../../shared/sat-constants';
import type { Poliza } from '../../shared/types';
import { supabase } from '../supabase';
import { fetchRelatedCfdiOverrides } from './supabase-cfdi-mappers';
import { assertSupabasePeriodOpen } from './supabase-polizas-mappers';
import { normalizeMexicoAccountingDate, resolveBatchContextThirdParty, runAutoPolizaFromCfdiWithClient, type AutoPolizaClientOptions } from './supabase-cfdi-poliza';
import { persistConcentratedPolizaGroupWithClient } from './supabase-cfdi-poliza-batch-helpers';
import { stripUndefinedKeys } from './supabase-cfdi-poliza-helpers';
import { loadBatchDocuments } from './supabase-batch-documents';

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
  const groupingMode = options?.groupingMode ?? 'PER_CFDI';
  const { uuidById, cfdiById, contextByCompanyId, sat69bMap, relatedCfdiOverrides } =
    await loadBatchDocuments(client, cfdiIds);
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
  const preparedByCompany = new Map<string, { pilot: boolean; items: BatchPreparedCfdiPlan[] }>();
  const effectiveDedByCfdiId = new Map<string, number>();

  for (let i = 0; i < cfdiIds.length; i++) {
    const id = cfdiIds[i]!;
    const cfdi = cfdiById.get(id);
    if (!cfdi) {
      errors.push({ cfdiId: id, error: 'CFDI no encontrado en el ADD' });
      continue;
    }
    try {
      if (cfdi.repSustituto) throw new Error('El REP original tiene sustituto. Revisa el cobro en la Bóveda.');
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
      const pilot = batchCtx?.reviewScope?.active;
      if (pilot === undefined) throw Error('No se pudo verificar el alcance contable de la empresa.');
      const plan = buildAddPosting(cfdi, accounts, {
        ...relatedOverrides,
        ...cleanOptions,
        rules: batchCtx?.rules ?? [],
        thirdParty: tp
      }, pilot);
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

      if (!(pilot && cfdi.isForeignNoCfdi) && (cfdi.tipoComprobante === 'I' || cfdi.tipoComprobante === 'E')) {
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

      const list = preparedByCompany.get(cfdi.companyId) ?? { pilot, items: [] };
      list.items.push({ cfdi, plan, accountingDate, year, period, counterpartyRfc: rfc });
      preparedByCompany.set(cfdi.companyId, list);
    } catch (e) {
      errors.push({ cfdiId: id, uuid: cfdi.uuid, error: e instanceof Error ? e.message : String(e) });
    }
  }

  let processedCount = errors.length;
  for (const [companyId, { pilot, items }] of preparedByCompany.entries()) {
    const needsReview = pilot || bankRegistryEnabled(contextByCompanyId.get(companyId)?.accounts ?? []);
    const groups = buildConcentratedBatchGroups(items, groupingMode, needsReview);
    for (const grp of groups) {
      try {
        const pol = await persistConcentratedPolizaGroupWithClient({
          client,
          companyId,
          grp,
          groupingMode, pilot: needsReview,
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
