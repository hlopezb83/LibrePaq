/** El porcentaje autorizado del tercero se conserva hasta el cálculo monetario. */
export function thirdPartyPercentage(value: unknown): number {
  if (value === undefined) return 100;
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) {
    throw new Error('Falta el porcentaje deducible del tercero.');
  }
  const percentage = Number(value);
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
    throw new Error('El porcentaje deducible del tercero debe estar entre 0 y 100.');
  }
  return percentage;
}
