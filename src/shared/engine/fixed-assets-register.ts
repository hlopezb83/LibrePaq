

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
