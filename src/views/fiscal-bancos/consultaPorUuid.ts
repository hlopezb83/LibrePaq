import { apiClient } from '../../lib/api-client';
import { statementHistory, statementLines } from '../../lib/librecarga/estados';
import { sumCents, fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { BankPeriod } from '../../lib/bank-review';
import type { BankReconciliationResponse, BankStatementLine, CfdiDocument, Poliza } from '../../shared/types';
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

type Found = {
  doc: CfdiDocument; entry: Poliza; pending: boolean;
  related?: { invoice: CfdiDocument; journal?: Poliza };
};
type Review = (Found & { message?: never }) | { message: string; entry?: never; doc?: never; pending?: never };

function linkedEntry(doc: CfdiDocument, entries: Poliza[]) {
  const hits = entries.filter(p => p.id === doc.polizaId);
  const entry = hits[0];
  if (!doc.polizaId || hits.length !== 1 || !entry || entry.reversedPolizaId ||
      entries.some(p => p.reversedPolizaId === doc.polizaId)) return;
  const refs = [entry.cfdiUuid, ...(entry.cfdiUuids ?? []), ...entry.movements.map(m => m.cfdiUuid)];
  return refs.some(id => id?.toUpperCase() === doc.uuid.toUpperCase()) ? entry : undefined;
}

function validDocument(doc: CfdiDocument, group: Group) {
  return doc.statusSat === 'VIGENTE' && !doc.libreCargaReversed && doc.moneda === 'MXN' &&
    doc.direction === (group.debit ? 'RECIBIDO' : 'EMITIDO');
}

// El UUID de cabecera por sí solo no acredita una relación única en un REP múltiple.
function references(rep: CfdiDocument, uuid: string) {
  return rep.relatedDocs?.some(dr => dr.idDocumento?.toUpperCase() === uuid) ||
    rep.uuidRelacionado?.toUpperCase() === uuid;
}

function paymentPair(doc: CfdiDocument, docs: CfdiDocument[], group: Group) {
  const candidates = doc.tipoComprobante === 'P' ? [doc] : docs.filter(d =>
    d.tipoComprobante === 'P' && validDocument(d, group) && references(d, doc.uuid.toUpperCase()));
  if (candidates.length !== 1 || !candidates[0]) return;
  const rep = candidates[0];
  const dr = rep.relatedDocs?.[0];
  if (group.rows.length !== 1 || !dr?.idDocumento || rep.relatedDocs?.length !== 1 ||
      docs.filter(d => d.uuid?.toUpperCase() === rep.uuid.toUpperCase()).length !== 1 ||
      dr.equivalenciaDrInvalida || dr.saldoInsolutoInconsistente ||
      (dr.monedaDr && dr.monedaDr !== 'MXN') || (dr.pagoMoneda && dr.pagoMoneda !== 'MXN') ||
      (dr.equivalenciaDr != null && dr.equivalenciaDr !== 1) ||
      toCents(dr.impPagado) !== toCents(group.amount) || toCents(rep.total) !== toCents(group.amount) ||
      (rep.uuidRelacionado && rep.uuidRelacionado.toUpperCase() !== dr.idDocumento.toUpperCase())) return;
  const invoices = docs.filter(d => d.uuid?.toUpperCase() === dr.idDocumento.toUpperCase());
  const invoice = invoices[0];
  if (invoices.length !== 1 || !invoice || !validDocument(invoice, group) ||
      invoice.tipoComprobante !== 'I' || invoice.metodoPago !== 'PPD' ||
      invoice.emisorRfc !== rep.emisorRfc || invoice.receptorRfc !== rep.receptorRfc ||
      toCents(invoice.total) < toCents(dr.impPagado)) return;
  return { rep, invoice };
}

// La consulta identifica documentos. Nunca aporta pares al motor de conciliación.
export async function reviewUuid(data: BankReconciliationResponse, group: Group, uuid: string): Promise<Review> {
  const company = data.account.companyId;
  const periods = reviewPeriods(group, data);
  const lists = await Promise.all(periods.map(({ year, month }) =>
    apiClient.getCfdis(company, { ejercicio: year, periodo: month, includeXml: false })));
  const docs = lists.flat().filter(d => d.companyId === company);
  const matchesUuid = docs.filter(d => d.uuid?.toUpperCase() === uuid.toUpperCase());
  const requested = matchesUuid[0];
  if (!requested) return { message: 'Sin CFDI con ese UUID en los meses consultados. Verifica el original en la Bóveda.' };
  if (matchesUuid.length !== 1 || !validDocument(requested, group) || data.account.currency !== 'MXN' ||
      !['I', 'P'].includes(requested.tipoComprobante)) {
    return { message: 'El CFDI requiere revisión. Comprueba su vigencia, moneda, sentido y total contra la selección.' };
  }
  const ppd = requested.tipoComprobante === 'I' && requested.metodoPago === 'PPD';
  const pair = ppd || requested.tipoComprobante === 'P' ? paymentPair(requested, docs, group) : undefined;
  if (!pair && requested.tipoComprobante === 'P') {
    return { message: 'No se pudo verificar una sola factura para este REP. Revisa los documentos relacionados, la moneda y los importes en la Bóveda.' };
  }
  const doc = pair?.rep ?? requested;
  if (toCents(doc.total) !== toCents(group.amount) && !ppd) {
    return { message: 'El CFDI requiere revisión. Comprueba su total contra la selección.' };
  }
  if (!doc.polizaId) return { message: 'El CFDI existe sin póliza vinculada. Revisa la Bóveda con Contabilidad.' };
  const books = await Promise.all(periods.map(({ year, month }) => apiClient.getPolizas(company, year, month)));
  const entries = books.flat().filter(p => p.companyId === company);
  const entry = linkedEntry(doc, entries);
  if (ppd && !pair && (entry?.tipo === 'DIARIO' || docs.some(d => d.tipoComprobante === 'P' && references(d, uuid.toUpperCase())))) {
    return { message: 'Factura PPD sin un pago único verificable. Busca el UUID del REP que corresponde al movimiento.' };
  }
  if (!entry || entry.tipo !== (group.debit ? 'EGRESO' : 'INGRESO') || toCents(doc.total) !== toCents(group.amount)) {
    return { message: 'No se confirmó una póliza vigente para el comprobante en estos meses. Revisa Libros.' };
  }
  const matches = entry.movements.filter(m => toCents(group.debit ? m.abono : m.cargo) === toCents(group.amount));
  const target = matches[0];
  if (matches.length !== 1 || !target || (target.accountCode !== '999-99-999' && target.accountId !== data.account.id)) {
    return { message: 'La póliza vinculada no tiene una contrapartida única para este auxiliar. Revisa la clasificación en Libros.' };
  }
  const journal = pair && linkedEntry(pair.invoice, entries);
  return { doc, entry, pending: target.accountCode === '999-99-999',
    related: pair && { invoice: pair.invoice, journal: journal?.tipo === 'DIARIO' ? journal : undefined } };
}
