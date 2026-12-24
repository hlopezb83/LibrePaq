import { z } from 'zod';
import { requireScope, cents, validateCash } from './rebuild-cash-validation';
export { transitKey } from './rebuild-cash-validation';

// PostgreSQL entrega importes exactos como texto, incluso al sumar muchas pólizas.
const amount = z.string().regex(/^-?\d+(?:\.\d{1,2})?$/);
const rate = z.string().regex(/^\d{1,15}(?:\.\d{1,8})?$/);
const currency = z.enum(['MXN', 'USD']);
const proposal = {
  proposal: z.guid(), status: z.enum(['pending', 'approved', 'rejected']),
  reason: z.string().nullish()
};
const distribution = { amount, reserved: amount, applied: amount, remaining: amount };
const cash = z.object({
  openings: z.array(z.object({
    ...proposal, accountId: z.guid(), date: z.iso.date(), currency, nominal: amount,
    bankBalance: amount, mxn: amount, rate,
    transit: z.array(z.object({ id: z.string().trim().min(1), amount, evidence: z.string().regex(/^sha256:[0-9a-f]{64}$/) }))
  })),
  lines: z.array(z.object({
    ...distribution, id: z.guid(), accountId: z.guid(), date: z.iso.date(), currency, sourceKey: z.string().min(1)
  })),
  clearances: z.array(z.object({
    ...proposal, opening: z.guid(), transitId: z.string().trim().min(1), line: z.guid()
  })).optional(),
  groups: z.array(z.object({
    ...proposal, reviewReason: z.string().nullish(), parts: z.array(z.object({
      line: z.guid(), movement: z.string().min(1), nominal: amount, rate, mxn: amount
    })).min(1)
  })),
  movements: z.array(z.object({
    ...distribution, id: z.string().min(1), journal: z.string().min(1), posted: z.boolean(),
    direction: z.enum(['in', 'out']).optional(), period: z.int().min(1).max(13).optional()
  }))
});
const count = z.int().nonnegative();
const account = z.object({
  id: z.guid(), code: z.string().trim().min(1), name: z.string(), currency: z.string(),
  isBank: z.boolean(), postable: z.boolean(), bankId: z.guid().nullable(),
  parent: z.guid().nullable(), opening: amount.nullable(),
  months: z.array(z.object({
    period: z.int().min(1).max(13), debit: amount, credit: amount, lines: z.int().positive()
  }))
});
const book = z.object({ id: z.guid(), journals: count, accounts: z.array(account) });
const snapshot = z.object({
  company: z.string().min(1), year: z.int(), run: z.guid(), revision: count,
  permission: z.enum(['prepare','review','read']), simulation: z.literal(true),
  sourceChanged: z.boolean(), sourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
  capturedAt: z.iso.datetime({ offset: true }), request: z.guid().nullable(),
  receiptRevision: count.nullable(), books: z.object({ snapshot: book, draft: book }),
  cash: cash.optional()
});
export type RebuildComparison = z.infer<typeof snapshot>;
export type RebuildAccount = z.infer<typeof account>;
export type RebuildCash = z.infer<typeof cash>;
export type RebuildScope = { company: string; year: number; run?: string; minimumRevision?: number };
export function readRebuildComparison(value: unknown, scope: RebuildScope): RebuildComparison {
  const result = snapshot.parse(value);
  requireScope(result.company === scope.company && result.year === scope.year &&
    (scope.run === undefined || scope.run === result.run) && result.revision >= (scope.minimumRevision ?? 0));
  const { snapshot: original, draft } = result.books;
  requireScope(original.id !== draft.id && original.journals >= draft.journals);
  const ids = new Set<string>();
  for (const current of [original, draft]) {
    const byId = new Map(current.accounts.map(a => [a.id, a]));
    const codes = new Set<string>();
    const banks = new Set<string>();
    for (const a of current.accounts) {
      const code = a.code.toUpperCase();
      requireScope(!ids.has(a.id) && !codes.has(code));
      ids.add(a.id);
      codes.add(code);
      if (a.parent) requireScope(a.parent !== a.id && byId.get(a.parent)?.postable === false);
      if (current === draft && a.isBank && a.postable) {
        requireScope(a.bankId !== null && !banks.has(a.bankId));
        banks.add(a.bankId!);
      }
      requireScope(new Set(a.months.map(m => m.period)).size === a.months.length);
    }
  }
  if (result.cash) validateCash(result.cash, draft.accounts, result.year);
  return result;
}
export function presentMoney(value: string) {
  return formatAmount(cents(value));
}
// La validación anterior garantiza una sola cuenta y un solo sentido por grupo.
export function groupAmounts(group: RebuildCash['groups'][number]) {
  return {
    nominal: formatAmount(group.parts.reduce((n, p) => n + cents(p.nominal), 0n)),
    mxn: formatAmount(group.parts.reduce((n, p) => n + cents(p.mxn), 0n))
  };
}
export function movementStatus(m: RebuildCash['movements'][number]) {
  if (m.posted) return 'Póliza preparada';
  if (cents(m.applied) === 0n) return cents(m.reserved) > 0n ? 'Por confirmar' : 'Sin propuesta activa';
  return cents(m.applied) < cents(m.amount) ? 'Reclasificación parcial' : 'Póliza incompleta';
}
export function formatAmount(value: bigint) {
  const abs = value < 0n ? -value : value;
  return (value < 0n ? '-' : '') + (abs / 100n).toLocaleString('es-MX') + '.' +
    String(abs % 100n).padStart(2, '0');
}
export function accountAmounts(a: RebuildAccount, period?: number) {
  const months = period === undefined ? a.months : a.months.filter(m => m.period === period);
  const debit = months.reduce((sum, m) => sum + cents(m.debit), 0n);
  const credit = months.reduce((sum, m) => sum + cents(m.credit), 0n);
  return {
    debit: formatAmount(debit), credit: formatAmount(credit),
    opening: a.opening === null ? null : formatAmount(cents(a.opening)),
    lines: months.reduce((n, m) => n + m.lines, 0)
  };
}
