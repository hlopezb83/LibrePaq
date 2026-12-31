import type { FixedAssetRecord } from '../types';


export function extractDepreciatedAssetCodes(
  polizas: ReadonlyArray<{
    concepto: string;
    origin?: string | null;
    movements?: ReadonlyArray<{ referencia?: string | null }>;
  }>
): Set<string> {
  const codes = new Set<string>();
  for (const p of polizas) {
    if (!hasExistingDepreciationPoliza([p])) continue;
    for (const m of p.movements ?? []) {
      const ref = m.referencia ?? '';
      if (ref.startsWith('DEP-')) codes.add(ref.slice(4));
    }
  }
  return codes;
}

export function resolveMesesDepreciadosAlCorte(
  mesesDepreciadosPrevios: number,
  entriesUpToCutoff: number,
  totalEntries: number
): number {
  const rawPrev = Math.max(0, Math.floor(mesesDepreciadosPrevios));
  if (totalEntries <= 0) return rawPrev;
  const baselinePre = Math.max(0, rawPrev - Math.max(0, Math.floor(totalEntries)));
  return baselinePre + Math.max(0, Math.floor(entriesUpToCutoff));
}

/**
 * Verifica si ya existe una póliza de depreciación mensual registrada en el periodo.
 */
export function hasExistingDepreciationPoliza(
  polizas: ReadonlyArray<{ concepto: string; origin?: string | null }>
): boolean {
  return polizas.some((p) => {
    if (p.origin === 'DEPRECIACION') return true;
    const norm = p.concepto.trim().toLowerCase();
    return (
      norm.startsWith('depreciación contable mensual de activos fijos') ||
      norm.startsWith('depreciacion contable mensual de activos fijos') ||
      norm.startsWith('depreciación mensual activos fijos') ||
      norm.startsWith('depreciacion mensual activos fijos')
    );
  });
}

export interface DepreciationHistoryLookup {
  mesesAlCorteByAssetId: Map<string, number>;
  depreciatedAssetIdsInPeriod: Set<string>;
}

export type DepreciatingAssets = ReadonlyArray<Pick<FixedAssetRecord, 'id' | 'mesesDepreciadosPrevios'>>;
export type DepreciationPeriod = { asset_id: string; ejercicio: number; periodo: number };

export function depreciationHistory(
  assets: DepreciatingAssets, rows: readonly DepreciationPeriod[], ejercicio: number, periodo: number
): DepreciationHistoryLookup {
  // El periodo 13 se identifica por separado, pero el corte contable termina en diciembre.
  const cutoffPeriod = Math.max(1, Math.min(12, periodo));
  const counts = new Map<string, { total: number; throughCutoff: number }>();
  const depreciatedAssetIdsInPeriod = new Set<string>();
  for (const row of rows) {
    const year = Number(row.ejercicio);
    const month = Number(row.periodo);
    const count = counts.get(row.asset_id) ?? { total: 0, throughCutoff: 0 };
    count.total++;
    if (year < ejercicio || (year === ejercicio && month <= cutoffPeriod)) count.throughCutoff++;
    if (year === ejercicio && month === periodo) depreciatedAssetIdsInPeriod.add(row.asset_id);
    counts.set(row.asset_id, count);
  }
  const mesesAlCorteByAssetId = new Map<string, number>();
  for (const { id, mesesDepreciadosPrevios } of assets) {
    const count = counts.get(id);
    const months = resolveMesesDepreciadosAlCorte(mesesDepreciadosPrevios, count?.throughCutoff ?? 0, count?.total ?? 0);
    mesesAlCorteByAssetId.set(id, months);
  }
  return { mesesAlCorteByAssetId, depreciatedAssetIdsInPeriod };
}
