import { apiClient } from '../../lib/api-client';
import { statementHistory, statementLines } from '../../lib/librecarga/estados';
import { sumCents, fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { BankPeriod } from '../../lib/bank-review';
import type { BankReconciliationResponse, BankStatementLine } from '../../shared/types';
import { sourcePages, verifiedMonth } from './evidenciaBancaria';

export function sourceGroup(data: BankReconciliationResponse, rows: BankStatementLine[]) {
  const first = rows[0];
  if (!first || data.account.currency !== 'MXN' || first.periodo < 1 || first.periodo > 12) return;
  const debit = first.cargoBanco > 0;
  const month = first.periodo;
  const year = first.ejercicio;
  if (rows.some(row => row.companyId !== data.account.companyId || row.accountId !== data.account.id ||
    row.matchedMovementId || (row.currency && row.currency !== 'MXN') ||
    row.periodo !== month || row.ejercicio !== year || row.fecha.slice(0, 7) !== year + '-' + String(month).padStart(2, '0') ||
    (debit ? row.cargoBanco <= 0 || row.abonoBanco !== 0 : row.abonoBanco <= 0 || row.cargoBanco !== 0))) return;
  const amount = fromCents(sumCents(rows.map(r => debit ? r.cargoBanco : r.abonoBanco)));
  return { year, month, debit, amount, rows };
}

type Group = NonNullable<ReturnType<typeof sourceGroup>>;
export async function original(scope: BankPeriod, data: BankReconciliationResponse, signal: AbortSignal) {
  const history = await statementHistory(scope, signal);
  const item = verifiedMonth(scope, { ...data, periodo: scope.month, ejercicio: scope.year }, history);
  if (!item?.count) return null;
  const rows = await statementLines(scope, item, signal);
  return { item, pages: sourcePages(data, rows) };
}

export function reviewPeriods(group: Group, data: BankReconciliationResponse) {
  const { year, month } = group;
  const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  const periods = [{ year, month }, next];
  if (data.periodo <= 12 && !periods.some(p => p.year === data.ejercicio && p.month === data.periodo)) {
    periods.push({ year: data.ejercicio, month: data.periodo });
  }
  return periods;
}

// La consulta identifica documentos. Nunca aporta pares al motor de conciliación.
export async function reviewUuid(data: BankReconciliationResponse, group: Group, uuid: string) {
  const company = data.account.companyId;
  const periods = reviewPeriods(group, data);
  const lists = await Promise.all(periods.map(({ year, month }) =>
    apiClient.getCfdis(company, { ejercicio: year, periodo: month, includeXml: false })));
  const docs = lists.flat().filter(d => d.companyId === company && d.uuid?.toUpperCase() === uuid);
  const doc = docs[0];
  if (!doc) return { message: 'Sin CFDI con ese UUID en los meses consultados. Verifica el original en la Bóveda.' };
  if (docs.length !== 1 || doc.statusSat !== 'VIGENTE' || doc.tipoComprobante !== 'I' ||
      doc.moneda !== data.account.currency || doc.direction !== (group.debit ? 'RECIBIDO' : 'EMITIDO') ||
      toCents(doc.total) !== toCents(group.amount)) {
    return { message: 'El CFDI requiere revisión. Comprueba su vigencia, moneda, sentido y total contra la selección.' };
  }
  if (!doc.polizaId) return { message: 'El CFDI existe sin póliza vinculada. Revisa la Bóveda con Contabilidad.' };
  const books = await Promise.all(periods.map(({ year, month }) => apiClient.getPolizas(company, year, month)));
  const entries = books.flat().filter(p => p.companyId === company);
  const entry = entries.find(p => p.id === doc.polizaId);
  if (!entry || entry.reversedPolizaId || entries.some(p => p.reversedPolizaId === doc.polizaId) ||
    entry.tipo !== (group.debit ? 'EGRESO' : 'INGRESO') ||
    ![entry.cfdiUuid, ...(entry.cfdiUuids ?? []), ...entry.movements.map(m => m.cfdiUuid)].some(id => id?.toUpperCase() === uuid)) {
    return { message: 'No se confirmó una póliza vigente para el comprobante en estos meses. Revisa Libros.' };
  }
  const matches = entry.movements.filter(m => toCents(group.debit ? m.abono : m.cargo) === toCents(group.amount));
  const target = matches[0];
  if (matches.length !== 1 || !target || (target.accountCode !== '999-99-999' && target.accountId !== data.account.id)) {
    return { message: 'La póliza vinculada no tiene una contrapartida única para este auxiliar. Revisa la clasificación en Libros.' };
  }
  return { doc, entry, pending: target.accountCode === '999-99-999' };
}
