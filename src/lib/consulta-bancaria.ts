import { z } from 'zod';
import type { BankDocument, InboxScope } from './librecarga/recepcion-bancaria';
import type { BankReconciliationResponse } from '../shared/types';

const target = z.object({
  company: z.string().min(1), account: z.string().min(1),
  year: z.int().min(1900).max(9998), month: z.int().min(1).max(12),
  line: z.string().min(1).max(180).optional(),
  cruce: z.object({ line: z.string().min(1).max(180), movement: z.string().min(1).max(180) }).optional(),
  originBank: z.guid().optional(), id: z.guid(), version: z.int().positive(),
});
export type BankTarget = z.infer<typeof target>;

// TanStack Router puede deserializar JSON de la URL. El prefijo mantiene un único parámetro de texto.
export function bankTargetSearch(scope: InboxScope, item: BankDocument, originBank?: string, cruce?: BankTarget['cruce']) {
  const { company, year, month } = scope;
  return { tab: 'CONCILIACION', consultaBanco: 'v1:' + JSON.stringify({
    company, year, month, originBank, cruce, account: item.accountId, id: item.id, version: item.version,
  }) };
}

export function parseBankTarget(raw: string, company: string) {
  if (!raw.startsWith('v1:') || raw.length > 1024) return null;
  try {
    const result = target.safeParse(JSON.parse(raw.slice(3)));
    return result.success && !(result.data.line && result.data.cruce) && result.data.company === company ? result.data : null;
  } catch { return null; }
}

// Nunca reconstruir la relación por importe o referencia.
export function focusedMatch(data: BankReconciliationResponse, pair: BankTarget['cruce']) {
  if (!pair) return data;
  const statementLines = data.statementLines.filter(l => l.id === pair.line && l.matchedMovementId === pair.movement);
  const bookMovements = data.bookMovements.filter(m => m.movementId === pair.movement);
  if (statementLines.length !== 1 || bookMovements.length !== 1 || !bookMovements[0]?.isMatched) return null;
  return { ...data, statementLines, bookMovements };
}

export function currentDocument(t: BankTarget, docs: BankDocument[][]) {
  const doc = docs.find(([first]) => first?.id === t.id)?.[0];
  const month = t.year + '-' + String(t.month).padStart(2, '0');
  return doc?.integrated && doc.status === 'verified' && doc.version === t.version &&
    doc.company === t.company && (!t.originBank || doc.bankId === t.originBank) && doc.accountId === t.account && doc.accountCode &&
    doc.from.slice(0, 7) <= month && doc.to.slice(0, 7) >= month ? doc : null;
}

export function validBankView(t: BankTarget, doc: Pick<BankDocument, 'accountCode' | 'currency'>, data: BankReconciliationResponse) {
  return data.account.companyId === t.company && data.account.id === t.account &&
    data.account.code === doc.accountCode && data.account.currency === doc.currency &&
    data.ejercicio === t.year && data.periodo === t.month;
}
