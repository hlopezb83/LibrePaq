import { z } from 'zod';

function normalizeSearchString(val: unknown): string | undefined {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    const unquoted =
      trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
        ? trimmed.slice(1, -1)
        : val;
    return unquoted.length > 0 ? unquoted : undefined;
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  return undefined;
}

const optionalSearchString = z.preprocess(normalizeSearchString, z.string().optional());

export const rootSearchSchema = z.object({
  companyId: optionalSearchString
});

export const addSearchSchema = z.object({
  sat: optionalSearchString,
  openSat: optionalSearchString,
  companyId: optionalSearchString
});

export const polizasSearchSchema = z.object({
  polizaId: optionalSearchString,
  ejercicio: optionalSearchString,
  search: optionalSearchString,
  folio: optionalSearchString,
  scope: optionalSearchString,
  periodo: optionalSearchString,
  nueva: optionalSearchString,
  action: optionalSearchString,
  companyId: optionalSearchString
});

export const cuentasSearchSchema = z.object({
  tab: optionalSearchString,
  search: optionalSearchString,
  companyId: optionalSearchString
});

export const fiscalBancosSearchSchema = z.object({
  consultaBanco: optionalSearchString,
  tab: optionalSearchString,
  companyId: optionalSearchString
});

export const reportesSearchSchema = z.object({
  tab: optionalSearchString,
  dossier: optionalSearchString,
  companyId: optionalSearchString
});

export const ajustesSearchSchema = z.object({
  tab: optionalSearchString,
  companyId: optionalSearchString
});

export const adminSearchSchema = z.object({
  tab: optionalSearchString,
  q: optionalSearchString,
  companyId: optionalSearchString
});

export function readSearchParam(search: unknown, key: string): string | undefined {
  if (!search || typeof search !== 'object') return undefined;
  const record = search as Record<string, unknown>;
  return normalizeSearchString(record[key]);
}
