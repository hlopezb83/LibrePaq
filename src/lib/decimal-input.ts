import { sanitizeDecimalInput as decimalDigits } from '../shared/number-input';

/** Conserva el punto durante la captura y limita la fracción sin redondear. */
export function sanitizeDecimalInput(raw: string, maxDecimals = 2): string {
  const cleaned = decimalDigits(raw);
  const [integer, fraction] = cleaned.split('.');
  if (fraction === undefined || maxDecimals <= 0) return integer ?? '';
  return `${integer}.${fraction.slice(0, maxDecimals)}`;
}

function decimalValue(raw: string, maxDecimals: number) {
  const cleaned = sanitizeDecimalInput(raw, maxDecimals);
  if (!cleaned || cleaned === '.') return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

export function parseDecimalDraft(raw: string, maxDecimals = 2): number {
  return decimalValue(raw, maxDecimals) ?? 0;
}

export function formatDecimalOnBlur(raw: string, maxDecimals = 2): string {
  return decimalValue(raw, maxDecimals)?.toFixed(Math.max(0, maxDecimals)) ?? '';
}
