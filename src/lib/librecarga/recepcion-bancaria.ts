import { z } from 'zod';
import { checkReviewMode, type Period } from '../bank-review';
import { getRequiredSupabase } from '../supabase';
import { statementLinesSchema, statementReceiptSchema } from './estados';

export type InboxScope = Period & { actor: string };
const itemSchema = statementReceiptSchema.safeExtend({
  company: z.string().min(1), bankId: z.guid(), bank: z.enum(['BASE', 'BBVA']).nullable(),
  last4: z.string().regex(/^\d{4}$/).nullable(),
  accountId: z.string().min(1).nullable(), accountCode: z.string().min(1).nullable(),
  hasMapping: z.boolean(), canImport: z.boolean(), integrated: z.boolean(), posted: z.int().nonnegative(),
});
export type BankDocument = z.infer<typeof itemSchema>;
const { company, id, version, support, accountId, count } = itemSchema.shape;
const ack = z.object({ company, id, version, support, accountId, count });

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw Error('Actualiza la recepción y verifica la cuenta y la versión vigentes.');
}

export function canIncorporate(item: BankDocument) {
  return !!item.bank && !!item.last4 && item.status === 'verified' && !item.integrated && item.posted === 0 && item.hasMapping &&
    !!item.accountId && !!item.accountCode && item.canImport;
}

function validateScope(scope: InboxScope, item?: BankDocument) {
  requireValid(checkReviewMode() && scope.company && scope.actor && Number.isInteger(scope.year) &&
    scope.year >= 1900 && scope.year <= 9998 && Number.isInteger(scope.month) && scope.month >= 1 && scope.month <= 12);
  if (!item) return;
  const month = scope.year + '-' + String(scope.month).padStart(2, '0');
  requireValid(item.company === scope.company && item.from <= item.to &&
    item.from.slice(0, 7) <= month && item.to.slice(0, 7) >= month && item.posted <= item.count);
}

async function query(scope: InboxScope, signal: AbortSignal, item?: BankDocument) {
  validateScope(scope, item);
  const { data, error } = await getRequiredSupabase().rpc('erp27_inbox_statements', {
    p_company: scope.company, p_year: scope.year, p_month: scope.month,
    p_id: item?.id ?? null, p_version: item?.version ?? null,
  }).abortSignal(signal);
  signal.throwIfAborted();
  requireValid(!error);
  return data;
}

export async function receivedStatements(scope: InboxScope, signal: AbortSignal) {
  const entries = z.array(itemSchema).parse(await query(scope, signal));
  const groups = new Map<string, BankDocument[]>();
  for (const row of entries) {
    validateScope(scope, row);
    const versions = groups.get(row.id) ?? [];
    const first = versions[0];
    requireValid(!first || (first.objectName === row.objectName && first.bankId === row.bankId &&
      first.currency === row.currency && first.from === row.from && first.to === row.to));
    versions.push(row);
    groups.set(row.id, versions);
  }
  return Array.from(groups.values(), versions => {
    versions.sort((a, b) => b.version - a.version);
    requireValid(new Set(versions.map(x => x.version)).size === versions.length);
    return versions;
  });
}

export async function receivedLines(scope: InboxScope, item: BankDocument, signal: AbortSignal) {
  const [row] = z.tuple([itemSchema.safeExtend({ lines: statementLinesSchema })]).parse(await query(scope, signal, item));
  requireValid(row.company === scope.company && row.id === item.id && row.version === item.version &&
    row.objectName === item.objectName && row.support === item.support && row.bankId === item.bankId &&
    row.currency === item.currency && row.status === item.status && row.from === item.from && row.to === item.to &&
    row.lines.length === item.count && row.count === item.count && new Set(row.lines.map(x => x.id)).size === row.lines.length);
  return row.lines;
}

export async function incorporateStatement(scope: InboxScope, record: BankDocument) {
  const item = itemSchema.parse(record);
  validateScope(scope, item);
  requireValid(canIncorporate(item) && item.accountId);
  const { data, error } = await getRequiredSupabase().rpc('erp27_import_statement', {
    p_company: scope.company, p_id: item.id, p_version: item.version, p_support: item.support, p_account: item.accountId,
  });
  requireValid(!error);
  const result = ack.parse(data);
  requireValid(result.company === scope.company && result.id === item.id && result.version === item.version &&
    result.support === item.support && result.accountId === item.accountId && result.count === item.count);
  return result;
}
