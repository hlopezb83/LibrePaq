import { z } from 'zod';
import { pdfSupport } from '../../../supabase/functions/librecarga/pdf';
import { checkReviewMode, type BankPeriod } from '../bank-review';
import { getRequiredSupabase } from '../supabase';

const date = z.iso.date();
const receipt = z.object({
  id: z.guid(),
  version: z.number().int().positive(),
  status: z.enum(['received', 'review', 'verified', 'withdrawn']),
  support: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  receivedAt: z.iso.datetime({ offset: true }),
  currency: z.enum(['MXN', 'USD']),
  objectName: z.string().regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f]{64}\.pdf$/),
  from: date,
  to: date,
  opening: z.number().nullable(),
  closing: z.number().nullable(),
  count: z.number().int().min(0).max(5000),
}).refine(row => row.objectName.endsWith('/' + row.id + '/' + row.support.slice(7) + '.pdf'));
const lines = z.array(z.object({
  id: z.guid(),
  date,
  description: z.string(),
  reference: z.string(),
  amount: z.number(),
  page: z.number().int().positive(),
})).max(5000);
export type StatementReceipt = z.infer<typeof receipt>;
export { receipt as statementReceiptSchema, lines as statementLinesSchema };

async function read(scope: BankPeriod, signal: AbortSignal, item?: StatementReceipt) {
  if (!checkReviewMode()) throw Error('No se pudo confirmar el permiso de lectura.');
  const { data, error } = await getRequiredSupabase().rpc('erp27_statements', {
    p_company: scope.company,
    p_account: scope.account,
    p_year: scope.year,
    p_month: scope.month,
    p_id: item?.id ?? null,
    p_version: item?.version ?? null,
  }).abortSignal(signal);
  if (error) throw Error('No se pudieron consultar los estados de cuenta de LibreCarga.');
  return data;
}
export async function statementHistory(scope: BankPeriod, signal: AbortSignal) {
  return z.array(receipt).parse(await read(scope, signal));
}
export async function statementLines(scope: BankPeriod, item: StatementReceipt, signal: AbortSignal) {
  const [result] = z.tuple([z.object({ id: z.string(), version: z.number(), support: z.string(), lines })])
    .parse(await read(scope, signal, item));
  if (result.id !== item.id || result.version !== item.version ||
    result.support !== item.support || result.lines.length !== item.count) {
    throw Error('La versión del estado de cuenta no coincide.');
  }
  return result.lines;
}

export async function statementPdf(item: StatementReceipt, signal: AbortSignal) {
  if (!checkReviewMode()) throw Error('No se pudo confirmar el permiso de lectura.');
  const { objectName, support } = receipt.parse(item);
  const { data, error } = await getRequiredSupabase().storage.from('librecarga-bank')
    .download(objectName, {}, { signal, cache: 'no-store' });
  if (error || !data || await pdfSupport(data) !== support) throw Error('No se pudo verificar el PDF original.');
  signal.throwIfAborted();
  return data;
}

// Mientras sólo haya cobertura parcial, la importación manual sigue disponible fuera del rango recibido.
export function monthCovered(scope: BankPeriod, records: StatementReceipt[]) {
  // La retirada es terminal para ese identificador. Las versiones anteriores sólo sirven de historial.
  const withdrawn = new Set(records.filter(row => row.status === 'withdrawn').map(row => row.id));
  const active = records.filter(row => !withdrawn.has(row.id));
  const month = scope.year + '-' + String(scope.month).padStart(2, '0');
  const days = new Date(Date.UTC(scope.year, scope.month, 0)).getUTCDate();
  for (let day = 1; day <= days; day++) {
    const date = month + '-' + String(day).padStart(2, '0');
    if (!active.some(row => row.from <= date && row.to >= date)) return false;
  }
  return true;
}
