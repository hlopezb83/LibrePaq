import { SAFETY_BOUNDS } from '../sat-constants';
import type { CfdiDocument, PolizaType } from '../types';
import type {
  AutoPolizaMovementDraft,
  AutoPolizaPlan,
  BatchPolizaGroupingMode
} from './auto-poliza-types';

export interface BatchPreparedCfdiPlan {
  cfdi: CfdiDocument;
  plan: AutoPolizaPlan;
  accountingDate: string;
  year: number;
  period: number;
  counterpartyRfc: string;
}

interface BatchTaggedMovement extends AutoPolizaMovementDraft {
  cfdiUuid: string;
  rfcContraparte: string;
  cfdiTotal: number;
  cfdiMoneda: string;
  cfdiTipoCambio: number;
}

export interface ConcentratedPolizaGroup {
  groupKey: string;
  polizaType: PolizaType;
  accountingDate: string;
  year: number;
  period: number;
  concepto: string;
  cfdiIds: string[];
  cfdiUuids: string[];
  primaryUuid: string;
  movements: BatchTaggedMovement[];
}

export function getCfdiCounterpartyRfc(
  cfdi: Pick<CfdiDocument, 'direction' | 'emisorRfc' | 'receptorRfc'>
): string {
  return (cfdi.direction === 'EMITIDO' ? cfdi.receptorRfc : cfdi.emisorRfc)
    .trim()
    .toUpperCase();
}

export function getCfdiAccountingDate(
  cfdi: Pick<CfdiDocument, 'tipoComprobante' | 'fecha' | 'fechaPago'>
): string {
  return (cfdi.tipoComprobante === 'P' || cfdi.tipoComprobante === 'N') && cfdi.fechaPago
    ? cfdi.fechaPago
    : cfdi.fecha;
}

export { checkCfdi69BBlock } from './efos-69b-block';
function buildGroupKey(
  item: BatchPreparedCfdiPlan,
  mode: BatchPolizaGroupingMode
): string {
  if (mode === 'BY_DAY') {
    return `${item.year}-${item.period}::${item.accountingDate}::${item.plan.polizaType}`;
  }
  if (mode === 'BY_RFC') {
    return `${item.year}-${item.period}::${item.plan.polizaType}::${item.counterpartyRfc || 'SIN_RFC'}`;
  }
  if (mode === 'BY_NOMINA') {
    if (item.cfdi.tipoComprobante === 'N') {
      return `NOMINA::${item.year}-${item.period}::${item.accountingDate}`;
    }
    return `SINGLE::${item.cfdi.id}`;
  }
  return `SINGLE::${item.cfdi.id}`;
}

function buildGroupConcept(
  items: readonly BatchPreparedCfdiPlan[],
  mode: BatchPolizaGroupingMode,
  accountingDate: string
): string {
  if (items.length === 1) return items[0]!.plan.polizaConcept;
  const first = items[0]!;
  if (mode === 'BY_DAY') {
    return `Póliza Concentrada ${accountingDate} (${items.length} CFDIs)`;
  }
  if (mode === 'BY_RFC') {
    const pTag = `P${String(first.period).padStart(2, '0')}/${first.year}`;
    return `Concentrado ${first.counterpartyRfc || 'RFC'} ${pTag} (${items.length} CFDIs)`;
  }
  if (mode === 'BY_NOMINA') {
    return `Nómina Concentrada ${accountingDate} (${items.length} recibos)`;
  }
  return first.plan.polizaConcept;
}

const MAX_GROUP_MOVEMENTS = Math.max(50, SAFETY_BOUNDS.MAX_POLIZA_MOVEMENTS - 50);

/**
 * Agrupa planes de auto-póliza en modo individual (PER_CFDI) o concentrado
 * (BY_DAY / BY_RFC / BY_NOMINA), preservando todos los UUIDs en cada partida
 * y en la cabecera para su registro en `poliza_cfdis`.
 */
export function buildConcentratedBatchGroups(
  items: readonly BatchPreparedCfdiPlan[],
  mode: BatchPolizaGroupingMode = 'PER_CFDI',
  splitBankFlows = true
): ConcentratedPolizaGroup[] {
  const buckets = new Map<string, BatchPreparedCfdiPlan[]>();
  const seenCfdiIds = new Set<string>();
  for (const item of items) {
    // P2-01: un mismo CFDI nunca debe duplicarse dentro de un lote/póliza concentrada.
    if (seenCfdiIds.has(item.cfdi.id)) continue;
    seenCfdiIds.add(item.cfdi.id);
    // Un RFC puede liquidar en distintos bancos, monedas y días. Separar grupos incompatibles.
    const bankId = item.plan.selectedBankId ??
      (splitBankFlows ? item.plan.movements.find(m => /^102([.-]|$)/.test(m.accountCode))?.accountId : undefined);
    const flow = bankId ? [bankId, item.accountingDate, item.cfdi.moneda] : [];
    const key = buildGroupKey(item, mode) + (flow.length ? '::' + JSON.stringify(flow) : '');
    const list = buckets.get(key);
    if (list) list.push(item);
    else buckets.set(key, [item]);
  }

  const groups: ConcentratedPolizaGroup[] = [];
  for (const [baseKey, bucketItems] of buckets.entries()) {
    const chunks: BatchPreparedCfdiPlan[][] = [];
    let currentChunk: BatchPreparedCfdiPlan[] = [];
    let currentMovCount = 0;

    for (const item of bucketItems) {
      const movLen = item.plan.movements.length;
      if (currentChunk.length > 0 && currentMovCount + movLen > MAX_GROUP_MOVEMENTS) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentMovCount = 0;
      }
      currentChunk.push(item);
      currentMovCount += movLen;
    }
    if (currentChunk.length > 0) chunks.push(currentChunk);

    chunks.forEach((chunkItems, chunkIdx) => {
      const first = chunkItems[0]!;
      const accountingDate = chunkItems.reduce(
        (maxD, it) => (it.accountingDate > maxD ? it.accountingDate : maxD),
        first.accountingDate
      );
      const cfdiIds = chunkItems.map((it) => it.cfdi.id);
      const cfdiUuids = Array.from(
        new Set(chunkItems.map((it) => it.cfdi.uuid.trim().toUpperCase()).filter(Boolean))
      );
      const movements: BatchTaggedMovement[] = [];
      for (const it of chunkItems) {
        const cleanUuid = it.cfdi.uuid.trim().toUpperCase();
        for (const m of it.plan.movements) {
          movements.push({
            ...m,
            cfdiUuid: cleanUuid,
            rfcContraparte: it.counterpartyRfc,
            cfdiTotal: it.cfdi.total,
            cfdiMoneda: it.cfdi.moneda || 'MXN',
            cfdiTipoCambio: it.cfdi.tipoCambio || 1
          });
        }
      }
      groups.push({
        groupKey: chunks.length > 1 ? `${baseKey}::${chunkIdx + 1}` : baseKey,
        polizaType: first.plan.polizaType,
        accountingDate,
        year: first.year,
        period: first.period,
        concepto: buildGroupConcept(chunkItems, mode, accountingDate),
        cfdiIds,
        cfdiUuids,
        primaryUuid: cfdiUuids[0] ?? '',
        movements
      });
    });
  }

  return groups;
}
