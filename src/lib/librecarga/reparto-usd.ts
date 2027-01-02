import { z } from 'zod';
import { getRequiredSupabase } from '../supabase';

const nominal = z.string().regex(/^\d+(?:\.\d+)?$/);
const movement = z.object({
  movementId: z.string(), journalId: z.string(), folio: z.number().int(),
  date: z.iso.date(), nominal, mxn: nominal, rate: nominal, reference: z.string().nullish(),
});
const line = z.object({
  lineId: z.string(), accountCode: z.string(), statementId: z.guid(), statementVersion: z.number().int(),
  date: z.iso.date(), currency: z.literal('USD'), amount: nominal, applied: nominal, remaining: nominal,
  direction: z.enum(['deposit', 'withdrawal']),
});
const candidates = line.extend({ candidates: z.array(movement) });
const preview = line.extend({ afterRemaining: nominal, revision: z.string(), selected: z.array(movement).min(1) });
const operation = preview.extend({
  requestId: z.guid(), status: z.enum(['approved', 'reversed']), reason: z.string(),
  approvedAt: z.iso.datetime({ offset: true }), reversedAt: z.iso.datetime({ offset: true }).nullable(),
  reverseReason: z.string().nullable(),
});
const operations = z.array(operation);
export type UsdDistributionPreview = z.infer<typeof preview>;
export type UsdDistributionOperation = z.infer<typeof operation>;

const messages: Record<string, string> = {
  BANK_USD_ACCESS: 'Se requiere acceso contable en esta empresa para revisar el reparto.',
  BANK_USD_ACCOUNT: 'La línea no pertenece a un auxiliar bancario USD habilitado.',
  BANK_USD_AVAILABLE: 'Las partidas seleccionadas superan el saldo disponible del renglón.',
  BANK_USD_EVIDENCE: 'Comprueba que la última versión verificada del extracto esté incorporada.',
  BANK_USD_INPUT: 'Revisa la selección y escribe un motivo con al menos 8 caracteres.',
  BANK_USD_LEGACY: 'La línea ya tiene un cruce anterior. Revisa su estado en Bancos.',
  BANK_USD_LINE: 'La línea ya se concilió o no está disponible para este reparto.',
  BANK_USD_MOVEMENT: 'Una partida cambió, ya fue aplicada o carece de importe y tipo de cambio documentados.',
  BANK_USD_PERIOD: 'El periodo está cerrado o está protegido por Reconstrucción.',
  BANK_USD_REQUEST: 'Recupera el acuse original para comprobar el estado de esta solicitud.',
  BANK_USD_VERSION: 'Cambió la línea o alguna partida. Obtén una nueva vista previa.',
};

async function query<T>(
  operation: PromiseLike<{ data: unknown; error: { message: string } | null }>, shape: z.ZodType<T>
): Promise<T> {
  const { data, error } = await operation;
  if (error) throw Error(messages[error.message] ?? 'No se pudo comprobar el reparto. Actualiza la información antes de reintentar.');
  return shape.parse(data);
}

export function usdDistributionCandidates(company: string, lineId: string, search: string) {
  return query(getRequiredSupabase().rpc('erp27_usd_distribution_candidates', {
    p_company: company, p_line: lineId, p_search: search,
  }), candidates);
}
export function usdDistributionHistory(company: string, lineId: string) {
  return query(getRequiredSupabase().rpc('erp27_usd_distribution_list', {
    p_company: company, p_line: lineId,
  }), operations);
}
export function previewUsdDistribution(company: string, lineId: string, movements: string[]) {
  return query(getRequiredSupabase().rpc('erp27_usd_distribution_preview', {
    p_company: company, p_line: lineId, p_movements: movements,
  }), preview);
}
export function applyUsdDistribution(company: string, plan: UsdDistributionPreview, request: string, reason: string) {
  return query(getRequiredSupabase().rpc('erp27_usd_distribution_apply', {
    p_company: company, p_line: plan.lineId, p_movements: plan.selected.map(m => m.movementId),
    p_revision: plan.revision, p_request: request, p_reason: reason,
  }), operation);
}
export function reverseUsdDistribution(company: string, request: string, reason: string) {
  return query(getRequiredSupabase().rpc('erp27_usd_distribution_reverse', {
    p_company: company, p_request: request, p_reason: reason,
  }), operation);
}
