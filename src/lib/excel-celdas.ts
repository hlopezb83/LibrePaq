import type { SheetData } from 'write-excel-file/browser';
import { sanitizeSpreadsheetText } from '../shared/date-utils';
import type { AccountWithBalance } from '../shared/types';
import type { DeliverableBrandingConfig } from './supabase/supabase-deliverables-branding';

export const xStr = (val: string | null | undefined, bold = false) => ({
  type: String,
  value: sanitizeSpreadsheetText(val ?? ''),
  fontWeight: bold ? ('bold' as const) : undefined
});

export const xNum = (value: number, bold = false, format = '$#,##0.00') => ({
  type: Number,
  value,
  format,
  fontWeight: bold ? ('bold' as const) : undefined
});

export function buildSignatureFooterRows(
  branding?: Partial<DeliverableBrandingConfig> | null
): SheetData {
  if (!branding) return [];
  const preparer = branding.preparerName?.trim() || 'Auxiliar Contable';
  const auditor = branding.auditorName?.trim() || '';
  const cedula = branding.auditorCedula?.trim() || '';
  const legalRep = branding.legalRepName?.trim() || '';
  const legalTitle = branding.legalRepTitle?.trim() || 'Representante Legal';
  const city = branding.issuanceCity?.trim() || '';
  const rows: SheetData = [[]];
  if (city) {
    rows.push([xStr(`Lugar de emisión: ${city}`)]);
  }
  rows.push([
    xStr(`Elaboró: ${preparer}`),
    xStr(auditor ? `Revisó / Dictaminó: ${auditor}${cedula ? ` (${cedula})` : ''}` : ''),
    xStr(legalRep ? `Autorizó: ${legalRep} (${legalTitle})` : '')
  ]);
  return rows;
}

export const signedBal = (a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA') =>
  a.nature === expected ? a.finalBalance : -a.finalBalance;

export const signedMes = (a: AccountWithBalance, expected: 'DEUDORA' | 'ACREEDORA') =>
  expected === 'ACREEDORA' ? a.periodCredits - a.periodCharges : a.periodCharges - a.periodCredits;
