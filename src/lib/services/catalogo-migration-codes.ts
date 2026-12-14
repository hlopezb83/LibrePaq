import { inferAccountNatureFromCode, inferAccountTypeFromCode } from '../../shared/catalogs/account-classification';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { AccountNature, AccountType } from '../../shared/types';

export function normalizeMigrationAccountCode(rawInput: string): string {
  const clean = rawInput.trim();
  if (/^\d{8}$/.test(clean)) {
    return `${clean.slice(0, 3)}-${clean.slice(3, 5)}-${clean.slice(5, 8)}`;
  }
  if (/^\d{11}$/.test(clean)) {
    return `${clean.slice(0, 4)}-${clean.slice(4, 7)}-${clean.slice(7, 11)}`;
  }
  return clean;
}

export function isValidMigrationAccountCode(code: string): boolean {
  return /^[A-Za-z0-9]{2,6}(-[A-Za-z0-9]{1,6}){1,4}$/.test(code);
}

/** Clasifica cuentas por prefijo numérico incluyendo 7xx (RIF) en INGRESOS/GASTOS, nunca ORDEN. */
export function inferTypeFromCode(code: string, rawTypeHint?: string, satGroupCode?: string): AccountType {
  return inferAccountTypeFromCode(code, rawTypeHint, satGroupCode);
}

export function inferNatureFromType(
  type: AccountType,
  rawNat?: string,
  code?: string,
  satGroupCode?: string
): AccountNature {
  return inferAccountNatureFromCode(type, rawNat, code, satGroupCode);
}

const CONTPAQI_TYPE_KEY_MAP: Record<string, { type: AccountType; nature: AccountNature }> = {
  A: { type: 'ACTIVO', nature: 'DEUDORA' },
  B: { type: 'ACTIVO', nature: 'ACREEDORA' },
  C: { type: 'PASIVO', nature: 'DEUDORA' },
  D: { type: 'PASIVO', nature: 'ACREEDORA' },
  E: { type: 'CAPITAL', nature: 'DEUDORA' },
  F: { type: 'CAPITAL', nature: 'ACREEDORA' },
  G: { type: 'INGRESOS', nature: 'ACREEDORA' },
  H: { type: 'GASTOS', nature: 'DEUDORA' },
  I: { type: 'ORDEN', nature: 'DEUDORA' },
  J: { type: 'ORDEN', nature: 'ACREEDORA' },
  K: { type: 'ORDEN', nature: 'DEUDORA' },
  L: { type: 'ORDEN', nature: 'ACREEDORA' }
};

/** Resuelve rubro y naturaleza en CONTPAQi TXT soportando claves oficiales A–L y hints de 2 letras (AD/PA/etc.). */
export function resolveContpaqiTypeAndNature(
  code: string,
  rawHint?: string,
  satGroupCode?: string
): { type: AccountType; nature: AccountNature } {
  const hint = (rawHint || '').trim().toUpperCase();
  const mapped = CONTPAQI_TYPE_KEY_MAP[hint];
  if (mapped) {
    if (hint === 'H' && code.startsWith('4')) {
      return { type: 'INGRESOS', nature: 'DEUDORA' };
    }
    if (hint === 'H' && code.startsWith('5')) {
      return { type: 'COSTOS', nature: 'DEUDORA' };
    }
    if ((hint === 'G' || hint === 'H') && code.startsWith('7')) {
      return { type: hint === 'G' ? 'INGRESOS' : 'GASTOS', nature: mapped.nature };
    }
    return mapped;
  }
  const type = inferTypeFromCode(code, hint, satGroupCode);
  const nature = inferNatureFromType(type, hint, code, satGroupCode);
  return { type, nature };
}

export function inferLevelFromCode(code: string): number {
  const parts = code.split(/[-.]/);
  if (parts.length <= 1) return 1;
  let nonZeroCount = 0;
  for (const seg of parts) {
    if (!/^0+$/.test(seg)) nonZeroCount += 1;
  }
  return Math.max(1, Math.min(SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL, nonZeroCount));
}

export function inferParentCodeFromSet(code: string, knownCodes: ReadonlySet<string>): string | null {
  const sep = code.includes('.') && !code.includes('-') ? '.' : '-';
  const parts = code.split(sep);
  for (let i = parts.length - 1; i >= 1; i -= 1) {
    if (/^0+$/.test(parts[i]!)) continue;
    const candidate = parts.map((seg, idx) => (idx >= i ? '0'.repeat(seg.length) : seg)).join(sep);
    if (candidate !== code && knownCodes.has(candidate)) {
      return candidate;
    }
  }
  if (parts.length > 3) {
    const truncated = parts.slice(0, parts.length - 1).join(sep);
    if (knownCodes.has(truncated)) return truncated;
  }
  return null;
}
