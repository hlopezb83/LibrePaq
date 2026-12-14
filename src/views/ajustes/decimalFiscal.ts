import { parseDecimalDraft } from '../../lib/decimal-input';

export function normalizeDecimalDraft(raw: string, max?: number): string {
  const num = parseDecimalDraft(raw, 4);
  return String(max !== undefined ? Math.min(max, num) : num);
}
