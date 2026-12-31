/**
 * Utilidades puras de entrada numérica decimal sin dependencias de navegador ni React.
 */

/**
 * Sanitiza un borrador de entrada decimal conservando únicamente dígitos (`0-9`)
 * y a lo sumo el primer punto decimal (`.`).
 */
export function sanitizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const dotIdx = cleaned.indexOf('.');
  if (dotIdx === -1) return cleaned;
  return cleaned.slice(0, dotIdx + 1) + cleaned.slice(dotIdx + 1).replace(/\./g, '');
}

/**
 * Convierte un borrador decimal en número finito no negativo (`0` si está vacío,
 * es un punto suelto `.`, no es finito o es negativo). Si se indica `max`, acota el resultado.
 */
export function parseDraftNumber(raw: string, max?: number): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.') return 0;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return 0;
  return max !== undefined ? Math.min(n, max) : n;
}

/** Inventarios y pedimentos aceptan el prefijo numérico sin limitar decimales. */
export function parseNonNegativeFloat(raw: string): number {
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}
