import { formatDecimalOnBlur, parseDecimalDraft } from '../../lib/decimal-input';

export function resolveMovementBlurAmount(draft: string | null): number | null {
  if (draft === null) return null;
  return parseDecimalDraft(formatDecimalOnBlur(draft));
}

export function formatMovementAmountDisplay(amount: number): string {
  if (!(amount > 0)) return '';
  if (!Number.isFinite(amount)) return Number(0).toFixed(2);
  return amount.toLocaleString('es-MX', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}
