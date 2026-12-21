import { getRequiredSupabase } from '../supabase';
import type { ClassificationLine, ClassificationRule } from './clasificacion';

export type ReclassQuery = {
  p_company: string;
  p_year: number;
  p_month: number;
  p_page: number;
  p_filter: 'all' | 'pending' | 'adjusted' | 'reversed';
  p_search: string;
};
export type ReclassRow = {
  movementId: string;
  journalId: string;
  journalType: string;
  folio: number;
  kind: string;
  date: string;
  journalDate: string;
  uuid: string | null;
  concept: string | null;
  lines: ClassificationLine[];
  currency: string | null;
  rate: number | null;
  mixed: boolean;
  supplier: string | null;
  rfc: string | null;
  satCode: string | null;
  amount: number;
  accountId: string;
  accountCode: string;
  accountName: string;
  segmentId: string | null;
  fingerprint: string;
  issue: 'period' | 'document' | 'journal' | 'currency' | 'adjusted' | 'amount' | 'mixed'
    | 'third_party' | 'cancelled' | 'cutoff' | 'fx_trade' | null;
  adjustmentId: string | null;
  adjustmentJournalId: string | null;
  adjustmentFolio: number | null;
  reversalJournalId: string | null;
  reversalFolio: number | null;
  reversalReason: string | null;
  cancellationPending: boolean;
  targetId: string | null;
  ruleId: string | null;
  ruleVersion: number | null;
  reason: string | null;
};
export type ReclassReport = { total: number; journals: number; rows: ReclassRow[]; rules: ClassificationRule[] };
export type ChangeRule = Omit<ClassificationRule, 'id' | 'version'> & Partial<Pick<ClassificationRule, 'id' | 'version'>>;
export type RuleOrigin = {
  sourceEvent: string; companyId: string; kind: 'purchase'; date: string; rfc: string; supplier: string;
  concept: string; satCode: string; segmentId: string | null; targetId: string; targetCode: string; targetName: string;
};
export type Adjustment = {
  movementId: string;
  fingerprint: string;
  targetId: string;
  reason: string;
  ruleId?: string;
  ruleVersion?: number;
};
export type Decision = { items: Adjustment[] } | { adjustment: string; reason: string };

const errors: Record<string, string> = {
  LC_RECLASS_ORIGIN: 'Verifica que exista un CFDI vigente con un único concepto y una sola cuenta de costo o gasto aprobada.',
  LC_RECLASS_OVERLAP: 'Ya existe una regla aplicable. Revisa las reglas de clasificación y su vigencia en Reclasificación.',
  LC_RECLASS_STALE: 'Cambió la partida o la regla. Consulta de nuevo y revisa la versión actual.',
  LC_RECLASS_TARGET: 'Elige una cuenta afectable de costos o gastos en pesos distinta de la original.',
  LC_RECLASS_RULE: 'Revisa los criterios, la vigencia y la versión de la regla.',
  LC_RECLASS_INVALID: 'Revisa los datos y el motivo antes de continuar.',
  LC_RECLASS_BLOCKED: 'La partida está bloqueada. Actualiza la consulta y verifica su soporte.',
  LC_PERIOD_LOCKED: 'El periodo está cerrado. Consulta un periodo abierto.',
  LC_NOT_CONNECTED: 'La conexión con LibreCarga ya no está activa. Verifica la vinculación.',
  LC_FORBIDDEN: 'Revisa la conexión y tus permisos contables para esta empresa.',
};
function result<T>({ data, error }: { data: T | null; error: { message: string } | null }): T {
  if (error || data == null) throw Error(errors[error?.message ?? ''] ??
    'No se pudo confirmar el resultado. Actualiza la consulta antes de reintentar.');
  return data;
}
export async function reclassReport(params: ReclassQuery, db = getRequiredSupabase()) {
  return result(await db.rpc('lc_reclass_report', params));
}
export async function classificationRules(company: string, db = getRequiredSupabase()) {
  return result(await db.rpc('lc_reclass_rules', { p_company: company }));
}
export async function ruleOrigin(company: string, source: string, db = getRequiredSupabase()) {
  const proof = result(await db.rpc('lc_reclass_origin', { p_company: company, p_event: source }));
  if (proof.companyId !== company || proof.sourceEvent !== source) throw Error(errors.LC_RECLASS_ORIGIN);
  return proof;
}
export async function saveRule(company: string, rule: ChangeRule, db = getRequiredSupabase()) {
  return result(await db.rpc('lc_reclass_rule', { p_company: company, p_rule: rule }));
}
export async function postDecision(company: string, decision: Decision, db = getRequiredSupabase()) {
  if ('items' in decision) {
    return result(await db.rpc('lc_reclass_apply', { p_company: company, p_items: decision.items }));
  }
  return result(await db.rpc('lc_reclass_reverse', {
    p_company: company, p_adjustment: decision.adjustment, p_reason: decision.reason,
  }));
}
