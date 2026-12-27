import { toCents } from '../../shared/engine/invariants-and-math';
import type { BankReconciliationResponse, CfdiDocument, Poliza } from '../../shared/types';
import type { BankPeriod } from '../../lib/bank-review';
import type { StatementReceipt, statementLines } from '../../lib/librecarga/estados';

export type PossibleEntry = {
  poliza: Poliza; cfdi: CfdiDocument; folio: string; name: string; temporary: boolean; beneficiary?: string;
};
export type BankEvidence = {
  entries: Map<string, PossibleEntry[]>;
  pages: Map<string, number>;
  document?: StatementReceipt;
  scope?: BankPeriod;
  checking?: boolean;
  failed?: boolean;
};

export function pendingClassification(poliza: Poliza) {
  return poliza.movements.some(m => m.accountCode === '999-99-999');
}

export function pendingBreakdown(data: BankReconciliationResponse) {
  const pending = data.statementLines.filter(l => !l.matchedMovementId);
  const current = pending.filter(l => l.ejercicio === data.ejercicio && l.periodo === data.periodo).length;
  return { current, previous: pending.length - current };
}

export function verifiedMonth(scope: BankPeriod, data: BankReconciliationResponse, rows: StatementReceipt[]) {
  if (scope.company !== data.account.companyId || scope.account !== data.account.id ||
    scope.year !== data.ejercicio || scope.month !== data.periodo) return;
  return verifiedReceipt(scope, data.account.currency, rows);
}

export function verifiedReceipt(scope: BankPeriod, currency: string | undefined, rows: StatementReceipt[]) {
  const latest = new Map<string, StatementReceipt>();
  for (const row of rows) {
    if (row.version > (latest.get(row.id)?.version ?? 0)) latest.set(row.id, row);
  }
  const current = [...latest.values()].filter(r => r.status !== 'withdrawn');
  const item = current[0];
  if (current.length !== 1 || !item || item.status !== 'verified' || item.currency !== currency ||
    rows.some(r => r.id === item.id && r.status === 'withdrawn')) return;
  const start = scope.year + '-' + String(scope.month).padStart(2, '0') + '-01';
  const end = new Date(Date.UTC(scope.year, scope.month, 0)).toISOString().slice(0, 10);
  return item.from === start && item.to === end ? item : undefined;
}

// Una referencia no es única. Exigimos una sola ocurrencia en ambos lados antes de indicar página.
export function sourcePages(data: BankReconciliationResponse, rows: Awaited<ReturnType<typeof statementLines>>) {
  const key = (date: string, ref: string, label: string, amount: number) =>
    JSON.stringify([date, ref.trim(), label.trim(), toCents(amount)]);
  const byKey = new Map<string, number | null>();
  for (const row of rows) {
    const k = key(row.date, row.reference, row.description, row.amount);
    byKey.set(k, byKey.has(k) ? null : row.page);
  }
  const result = new Map<string, number>();
  const seen = new Map<string, string>();
  for (const line of data.statementLines) {
    if (line.accountId !== data.account.id || line.companyId !== data.account.companyId ||
      (line.currency && line.currency !== data.account.currency)) continue;
    const k = key(line.fecha.slice(0, 10), line.referencia, line.descripcion, line.abonoBanco - line.cargoBanco);
    const page = byKey.get(k);
    if (!page) continue;
    const previous = seen.get(k);
    if (previous) result.delete(previous);
    else { seen.set(k, line.id); result.set(line.id, page); }
  }
  return result;
}

// Este índice sólo ofrece documentos para inspección. Nunca alimenta el motor de cruces.
export function possibleEntries(data: BankReconciliationResponse, polizas: Poliza[], cfdis: CfdiDocument[]) {
  const result = new Map<string, PossibleEntry[]>();
  const { account, ejercicio, periodo } = data;
  if (account.currency !== 'MXN') return result;
  const byId = new Map(polizas.filter(p => p.companyId === account.companyId &&
    p.ejercicio === ejercicio && p.periodo === periodo && !p.reversedPolizaId).map(p => [p.id, p]));
  const reversed = new Set(polizas.filter(p => p.companyId === account.companyId).map(p => p.reversedPolizaId));
  const index = new Map<string, PossibleEntry[]>();
  const key = (date: string, debit: boolean, amount: number) =>
    JSON.stringify([date.slice(0, 10), debit, toCents(amount)]);
  for (const doc of cfdis) {
    if (doc.companyId !== account.companyId || !doc.polizaId || !doc.uuid || doc.moneda !== account.currency ||
      doc.tipoComprobante !== 'I' || doc.statusSat !== 'VIGENTE' || !(doc.total > 0)) continue;
    const p = byId.get(doc.polizaId);
    const debit = doc.direction === 'RECIBIDO';
    if (!p || reversed.has(p.id) || p.tipo !== (debit ? 'EGRESO' : 'INGRESO') ||
      p.fecha.slice(0, 10) !== doc.fecha.slice(0, 10)) continue;
    const uuids = [p.cfdiUuid, ...(p.cfdiUuids ?? []), ...p.movements.map(m => m.cfdiUuid)].filter(Boolean);
    if (uuids.length && !uuids.some(id => id?.toUpperCase() === doc.uuid.toUpperCase())) continue;
    const matching = p.movements.filter(m => toCents(debit ? m.abono : m.cargo) === toCents(doc.total));
    if (!matching.length) continue;
    const k = key(p.fecha, debit, doc.total);
    const list = index.get(k) ?? [];
    const beneficiary = matching.length === 1 && debit ? matching[0]?.beneficiaryName?.trim() : undefined;
    list.push({ poliza: p, cfdi: doc, beneficiary, folio: [doc.serie, doc.folio].filter(Boolean).join('-') || doc.uuid,
      name: debit ? doc.emisorNombre : doc.receptorNombre,
      temporary: matching.some(m => m.accountCode === '999-99-999') });
    index.set(k, list);
  }
  for (const line of data.statementLines) {
    if (line.matchedMovementId || line.ejercicio !== ejercicio || line.periodo !== periodo ||
      line.companyId !== account.companyId || line.accountId !== account.id ||
      (line.currency && line.currency !== account.currency) || (line.cargoBanco > 0) === (line.abonoBanco > 0)) continue;
    const entries = index.get(key(line.fecha, line.cargoBanco > 0, line.cargoBanco || line.abonoBanco));
    if (entries) result.set(line.id, entries);
  }
  return result;
}
