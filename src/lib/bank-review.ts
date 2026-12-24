import { z } from 'zod';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { getRequiredSupabase, isCiMockSupabaseMode, isSupabaseConfigured } from './supabase';
import { pilot2027 } from '../shared/pilot2027';

export interface Period {
  company: string;
  year: number;
  month: number;
}
export interface BankPeriod extends Period {
  account: string;
}
const proposal = z.object({
  line_id: z.string(),
  movement_id: z.string(),
  bank_date: z.string(),
  book_date: z.string(),
  amount: z.number(),
  currency: z.string(),
  bank_ref: z.string().nullable(),
  book_ref: z.string().nullable(),
  bank_label: z.string().nullable(),
  book_label: z.string().nullable(),
  token: z.string(),
  exact: z.boolean(),
});
export type BankProposal = z.infer<typeof proposal>;
const review = z.object({
  document: z.string(),
  version: z.string(),
  folio: z.string().nullable(),
  emisor_nombre: z.string(),
  total: z.number(),
  moneda: z.string(),
  poliza_id: z.string().nullable(),
  versioned: z.boolean().optional(),
  decision: z.string(),
  nature: z.string(),
  reason: z.string(),
  percentage: z.number().nullable(),
});
export type FiscalReview = z.infer<typeof review>;
export function checkReviewMode() {
  return pilot2027 || (isSupabaseConfigured && !isCiMockSupabaseMode() && !isGuestDemoMode());
}
function client() {
  if (!checkReviewMode()) throw Error('Piloto no habilitado');
  return getRequiredSupabase();
}
export async function reviewAccess(company: string) {
  const { data, error } = await client().rpc('erp27_access', { p_company: company });
  if (error) throw Error('No se pudieron verificar los permisos de conciliación.');
  return z.object({ bank: z.boolean(), review: z.boolean(), legacy: z.boolean() }).parse(data);
}
// Volver a comprobar al escribir. No recurrir a la ruta que contabiliza si no hay autorización.
export async function usesReview(company: string) {
  if (pilot2027) return true;
  if (!checkReviewMode()) return false;
  const access = await reviewAccess(company);
  if (access.bank === access.legacy) throw Error('No se puede operar con la empresa seleccionada.');
  return access.bank;
}
async function bank(s: BankPeriod, selection: Record<string, string>[] | null) {
  const { data, error } = await client().rpc('erp27_bank', {
    p_company: s.company,
    p_account: s.account,
    p_year: s.year,
    p_month: s.month,
    p_selection: selection,
  });
  if (error)
    throw Error('Revisa permisos, cierre y vigencia de los movimientos. Vuelve a calcular las propuestas.');
  return data;
}
export async function previewBankReconciliation(s: BankPeriod) {
  return proposal.array().parse(await bank(s, null));
}
export function selectionFor(rows: BankProposal[], reason: string) {
  if (
    !rows.length ||
    rows.length > 500 ||
    new Set(rows.map((r) => r.line_id)).size !== rows.length ||
    new Set(rows.map((r) => r.movement_id)).size !== rows.length
  )
    throw Error('Selección duplicada o vacía');
  if (rows.some((r) => !r.exact) && (rows.length > 1 || !reason.trim()))
    throw Error('Revisa de forma individual y justifica el cruce');
  return rows.map(({ line_id, movement_id, token }) => ({ line_id, movement_id, token, reason: reason.trim() }));
}
export async function confirmBankReconciliation(s: BankPeriod, rows: BankProposal[], reason = '') {
  return z.object({ matchedCount: z.number() }).parse(await bank(s, selectionFor(rows, reason)));
}
export async function fiscalReviews(s: Period, decision: Record<string, string> | null = null) {
  const { data, error } = await client().rpc('erp27_fiscal', {
    p_company: s.company,
    p_year: s.year,
    p_month: s.month,
    p_decision: decision,
  });
  if (error) throw Error('Comprueba autorización del despacho, periodo abierto y versión vigente.');
  return review.array().parse(data);
}
