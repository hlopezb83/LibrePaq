/**
 * Retorna el primer día calendario del ejercicio y periodo contable (YYYY-MM-01).
 */
export function getFirstDateForPeriod(year?: number | null, period?: number | null): string {
  const safeYear = year && year >= 2000 && year <= 2100 ? year : 2026;
  const normalizedMonth =
    period && period >= 1 && period <= 12 ? period : period === 13 ? 12 : 10;
  const monthStr = String(normalizedMonth).padStart(2, '0');
  return `${safeYear}-${monthStr}-01`;
}

/**
 * Retorna el último día calendario del ejercicio y periodo contable (YYYY-MM-DD),
 * calculando con precisión años bisiestos y meses de 28, 29, 30 o 31 días.
 */
export function getLastDateForPeriod(year?: number | null, period?: number | null): string {
  const safeYear = year && year >= 2000 && year <= 2100 ? year : 2026;
  const normalizedMonth =
    period && period >= 1 && period <= 12 ? period : period === 13 ? 12 : 10;
  const monthStr = String(normalizedMonth).padStart(2, '0');
  const lastDay = new Date(safeYear, normalizedMonth, 0).getDate();
  return `${safeYear}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
}

/**
 * Retorna la fecha de cierre del periodo contable activo (YYYY-MM-DD).
 */
export function getDefaultDateForPeriod(year?: number | null, period?: number | null): string {
  return getLastDateForPeriod(year, period);
}

/**
 * Formatea la leyenda de fecha de corte para Balance General / Dossier (maneja Mes 13).
 */
export function formatBalanceCutoffLabel(
  year: number,
  period: number,
  mesNombre: string
): string {
  if (period === 13) {
    return `Al 31 de Diciembre de ${year} (Cierre Mes 13)`;
  }
  const clamped = Math.min(12, Math.max(1, period || 1));
  const lastDay = new Date(year, clamped, 0).getDate();
  return `Al ${String(lastDay).padStart(2, '0')} de ${mesNombre} de ${year}`;
}

/**
 * Formatea la leyenda de rango acumulado para Estado de Resultados Integral (maneja Mes 13).
 */
export function formatIncomePeriodLabel(
  year: number,
  period: number,
  mesNombre: string
): string {
  if (period === 13) {
    return `Del 01 de Enero al 31 de Diciembre de ${year} (Cierre Mes 13)`;
  }
  const clamped = Math.min(12, Math.max(1, period || 1));
  const lastDay = new Date(year, clamped, 0).getDate();
  return `Del 01 de Enero al ${String(lastDay).padStart(2, '0')} de ${mesNombre} de ${year}`;
}
