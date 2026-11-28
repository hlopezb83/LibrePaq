/**
 * Utilidades para captura y normalización de importes decimales en formularios contables.
 * Tolera símbolos `$`, espacios y comas de miles, limitando a `maxDecimals` decimales (2 por defecto).
 */

/**
 * Limpia un borrador de entrada decimal conservando solo dígitos y el primer punto decimal.
 */
export function sanitizeDecimalInput(raw: string, maxDecimals = 2): string {
  const cleaned = raw.replace(/[\s$,]/g, '').replace(/[^0-9.]/g, '');
  if (!cleaned) return '';

  const dotIndex = cleaned.indexOf('.');
  if (dotIndex === -1) {
    return cleaned;
  }

  const integerPart = cleaned.slice(0, dotIndex);
  const rawFraction = cleaned.slice(dotIndex + 1).replace(/\./g, '');
  if (maxDecimals <= 0) {
    return integerPart;
  }

  return `${integerPart}.${rawFraction.slice(0, maxDecimals)}`;
}

/**
 * Convierte un borrador decimal en número finito (`0` si está vacío o incompleto).
 */
export function parseDecimalDraft(raw: string, maxDecimals = 2): number {
  const sanitized = sanitizeDecimalInput(raw, maxDecimals);
  if (!sanitized || sanitized === '.') return 0;
  const parsed = Number(sanitized);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Formatea un borrador decimal al perder el foco con exactamente `maxDecimals` decimales.
 * Devuelve cadena vacía si el campo quedó vacío o sin dígitos válidos.
 */
export function formatDecimalOnBlur(raw: string, maxDecimals = 2): string {
  const sanitized = sanitizeDecimalInput(raw, maxDecimals);
  if (!sanitized || sanitized === '.') return '';
  const parsed = Number(sanitized);
  if (!Number.isFinite(parsed)) return '';
  return parsed.toFixed(Math.max(0, maxDecimals));
}
