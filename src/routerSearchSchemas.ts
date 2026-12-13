import { z } from 'zod';

export function normalizeSearchString(val: unknown): string | undefined {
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

export type AddRouteSearch = z.infer<typeof addSearchSchema>;
export type PolizasRouteSearch = z.infer<typeof polizasSearchSchema>;
export type CuentasRouteSearch = z.infer<typeof cuentasSearchSchema>;
export type FiscalBancosRouteSearch = z.infer<typeof fiscalBancosSearchSchema>;
export type ReportesRouteSearch = z.infer<typeof reportesSearchSchema>;
export type AjustesRouteSearch = z.infer<typeof ajustesSearchSchema>;
export type AdminRouteSearch = z.infer<typeof adminSearchSchema>;

export function readSearchParam(search: unknown, key: string): string | undefined {
  if (!search || typeof search !== 'object') return undefined;
  const record = search as Record<string, unknown>;
  return normalizeSearchString(record[key]);
}
