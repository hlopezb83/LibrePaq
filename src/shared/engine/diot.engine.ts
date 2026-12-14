import type { AccountWithBalance, DiotReportResponse, DiotSupplierRow, Poliza } from '../types';
import { reconstructGrossIvaAfterProvision } from './fiscal-trial-balance.helper';
import { fromCents, sumCents, toCents } from './invariants-and-math';
import { buildDiot54BatchLine, generateDiotTxt, validateDiotBatchLines, type DiotBatchValidationWarning, type DiotTipoOperacion, type DiotTipoTercero, type DiotTxtRowInput } from './diot-txt';
import { type DiotComputationParams, indexPaidDocuments } from './diot-period';
export { type DiotComputationParams } from './diot-period';
import { groupDiotSuppliers } from './diot-suppliers';

export {
  buildDiot54BatchLine,
  generateDiotTxt,
  validateDiotBatchLines,
  type DiotBatchValidationWarning,
  type DiotTipoOperacion,
  type DiotTipoTercero,
  type DiotTxtRowInput
};

function computeReconstructedIvaTrasladado(trialBalance: readonly AccountWithBalance[], periodPolizas?: readonly Poliza[]): number {
  const ivaCobradoAccs = trialBalance.filter(
    (a) => a.isAffectable !== false && (a.satGroupCode === '208.01' || a.satGroupCode?.startsWith('208.01') || a.code.startsWith('208-01'))
  );
  const ivaPagadoAccs = trialBalance.filter(
    (a) => a.isAffectable !== false && (a.satGroupCode === '118.01' || a.satGroupCode === '118.02' || a.code.startsWith('118-01') || a.code.startsWith('118-02'))
  );
  const { tbIvaCobrado } = reconstructGrossIvaAfterProvision(trialBalance, ivaCobradoAccs, ivaPagadoAccs, periodPolizas);
  if (tbIvaCobrado > 0) return tbIvaCobrado;
  const netCobradoCents = sumCents(ivaCobradoAccs.map((a) => a.periodCredits - a.periodCharges));
  const sum208ChargesCents = sumCents(ivaCobradoAccs.map((a) => a.periodCharges));
  const hasProvisionCred = trialBalance.some((a) => {
    if (a.isAffectable === false) return false;
    const is213 = a.code === '213-01-001' || a.satGroupCode === '213.01';
    const is113 = a.code === '113-01-001' || a.satGroupCode === '113.01';
    return (is213 && toCents(a.periodCredits) > 0) || (is113 && toCents(a.periodCharges) > 0);
  });
  return netCobradoCents === 0 && sum208ChargesCents > 0 && hasProvisionCred ? fromCents(sum208ChargesCents) : 0;
}

/**
 * Motor único de cálculo y generación de layout DIOT (Formato SAT 2025/2026 de 54 campos)
 * compartido entre SQLite local y Supabase Cloud.
 */
export interface DiotExtendedTotals {
  actosPagados16: number;
  actosPagados16Only: number;
  actosPagados8: number;
  actosPagados0: number;
  actosExentos: number;
  importacionesTangibles16: number;
  importacionesIntangibles16: number;
  ivaAcreditable16: number;
  ivaAcreditable8: number;
  ivaRetenido: number;
  isrRetenido: number;
  ivaTrasladadoCobrado: number;
  ivaNetoCargoFavor: number;
}

export function computeDiotReportData(params: DiotComputationParams): DiotReportResponse & {
  totals: DiotExtendedTotals; validationWarnings: DiotBatchValidationWarning[];
} {
  const { company, ejercicio, periodo, trialBalance, periodPolizas } = params;
  const paid = indexPaidDocuments(params);

  const { unpostedPaidCfdisCount, byRfcOp, efosWarnings } = groupDiotSuppliers(params, paid);

  const internalRows = Array.from(byRfcOp.values());
  const rows: DiotSupplierRow[] = internalRows.map((r) => ({
    rfc: r.rfc, nombre: r.nombre, tipoTercero: r.tipoTercero, tipoOperacion: r.tipoOperacion as DiotSupplierRow['tipoOperacion'],
    actosPagados16: r.actosPagados16, actosPagados8: r.actosPagados8, actosPagados0: Math.max(0, r.actosPagados0),
    actosExentos: Math.max(0, r.actosExentos), iepsPagado: r.iepsPagado, ivaAcreditable16: r.ivaAcreditable16,
    ivaRetenido: r.ivaRetenido, isrRetenido: r.isrRetenido, totalPagado: r.totalPagado, cfdiCount: r.cfdiCount,
    ...(r.importacionesTangibles16 ? { importacionesTangibles16: r.importacionesTangibles16 } : {}),
    ...(r.importacionesIntangibles16 ? { importacionesIntangibles16: r.importacionesIntangibles16 } : {}),
    batchLine: buildDiot54BatchLine({
      ...r,
      actosPagados0: Math.max(0, r.actosPagados0),
      actosExentos: Math.max(0, r.actosExentos),
      actosNoObjeto: Math.max(0, r.actosNoObjeto),
      actosNoObjetoExtranjero: Math.max(0, r.actosNoObjetoExtranjero),
      ivaAcreditable16: r.ivaAcreditable16Only
    })
  } as DiotSupplierRow));

  const actosPagados16Only = fromCents(sumCents(internalRows.map((r) => r.actosPagados16)));
  const actosPagados8Total = fromCents(sumCents(internalRows.map((r) => r.actosPagados8 || 0)));
  const actosPagados0Total = fromCents(sumCents(rows.map((r) => r.actosPagados0 || 0)));
  const actosExentosTotal = fromCents(sumCents(rows.map((r) => r.actosExentos || 0)));
  const importacionesTangibles16Total = fromCents(sumCents(internalRows.map((r) => r.importacionesTangibles16)));
  const importacionesIntangibles16Total = fromCents(sumCents(internalRows.map((r) => r.importacionesIntangibles16)));
  const ivaAcreditable8Total = fromCents(sumCents(internalRows.map((r) => r.ivaAcreditable8 || 0)));
  const actosPagados16 = fromCents(
    toCents(actosPagados16Only) + toCents(actosPagados8Total) + toCents(importacionesTangibles16Total) + toCents(importacionesIntangibles16Total)
  );
  const ivaAcreditable16 = fromCents(sumCents(rows.map((r) => r.ivaAcreditable16)));
  const ivaRetenido = fromCents(sumCents(rows.map((r) => r.ivaRetenido)));
  const isrRetenido = fromCents(sumCents(rows.map((r) => r.isrRetenido)));
  const ivaTrasladadoCobrado = computeReconstructedIvaTrasladado(trialBalance, periodPolizas);
  const ivaNetoCargoFavor = fromCents(toCents(ivaTrasladadoCobrado) - toCents(ivaAcreditable16));
  const mesStr = String(periodo).padStart(2, '0');

  return {
    company, ejercicio, periodo, rows,
    totals: {
      actosPagados16, actosPagados16Only, actosPagados8: actosPagados8Total,
      actosPagados0: actosPagados0Total, actosExentos: actosExentosTotal,
      importacionesTangibles16: importacionesTangibles16Total,
      importacionesIntangibles16: importacionesIntangibles16Total,
      ivaAcreditable16, ivaAcreditable8: ivaAcreditable8Total,
      ivaRetenido, isrRetenido, ivaTrasladadoCobrado, ivaNetoCargoFavor
    },
    batchTxtContent: rows.map((r) => r.batchLine).join('\n'),
    filename: `DIOT_${company.rfc}_${ejercicio}_${mesStr}.txt`,
    unpostedPaidCfdisCount,
    validationWarnings: [...efosWarnings, ...validateDiotBatchLines(rows)]
  };
}
