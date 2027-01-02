import type { Proposal } from './types';
import { getRequiredSupabase } from '../supabase';

export const historyLabels = {
  cancellation_conflict: 'Baja por verificar',
  mismatch: 'Diferencias fiscales o de póliza',
  ambiguous: 'Varias coincidencias',
  candidate: 'Posible CFDI por folio',
  review: 'Revisión documental',
  missing: 'UUID ausente de la Bóveda',
  pending: 'Pendiente de completar o revisar',
  foreign_pdf: 'Gasto extranjero con PDF',
  vault_only: 'Solo en Bóveda',
  linked: 'Con póliza vigente',
  cancelled: 'Cancelación registrada',
};
type Category = keyof typeof historyLabels;
export type HistoryFilter = Category | 'all';
export type HistoryRow = {
  id: string | null;
  kind: Proposal['kind'] | null;
  version: number | null;
  status: Proposal['status'] | null;
  reference: string;
  date: string;
  uuid: string | null;
  category: Category;
  candidates: string[];
  candidateCount: number;
  activeUses: number;
  cancelledUses: number;
  reason: string | null;
  confirmed: boolean | null;
  sat: string | null;
  verified: string | null;
  checkedAt: string | null;
  xml: 'same' | 'equivalent' | 'different' | 'origin' | 'vault' | 'none';
  journalType: string | null;
  journalFolio: number | null;
};
export type HistoryResult = {
  total: number;
  uniqueUuids: number;
  counts: Partial<Record<Category, number>>;
  rows: HistoryRow[];
};
export type HistoryQuery = {
  p_company: string;
  p_year: number;
  p_month: number;
  p_filter: HistoryFilter;
  p_page: number;
  p_search: string;
};
export async function historyReport(params: HistoryQuery, db = getRequiredSupabase()) {
  const { data, error } = await db.rpc('lc_history_report', params);
  if (error || !data) throw Error(error?.message || 'El cruce histórico no está disponible.');
  return data;
}
