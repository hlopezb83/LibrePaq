import { expect, spyOn, test } from 'bun:test';
import { render } from './fiscal-bancos-render';
import { fiscalClient } from './fiscal-bancos-escenarios';
import { invoiceHistory } from '../src/lib/librecarga/cobertura';
import { CoberturaPrevia } from '../src/views/librecarga/CoberturaPrevia';
import { getRequiredSupabase } from '../src/lib/supabase';
import { reviewError } from '../src/lib/librecarga/erroresRevision';

const company = 'prueba', event = crypto.randomUUID(), source = crypto.randomUUID();
const cost = {source, original: 100, covered: 40, remaining: 60, currency: 'USD', review: false} as const;
const row = {source, journal: 'p1', folio: '102', date: '2026-10-12', currency: 'USD', amount: 100, conflict: true};

test('El contador ve la póliza de la provisión y el saldo aún sin facturar', () => {
  const q = fiscalClient();
  const key = ['lc', company, 'cobertura', event];
  const draw = () => render(<CoberturaPrevia company={company} event={event} coverage={[cost]}/>, false, q);
  expect(draw()).toContain('Buscando pólizas');
  q.setQueryData(key, [row]);
  const prior = draw();
  expect(prior).toContain('Póliza 102');
  expect(prior).toContain('Antes de aprobar');
  q.setQueryData(key, [{...row, amount: 60, conflict: false}]);
  const corrected = draw();
  expect(corrected).toContain('Póliza 102');
  expect(corrected).not.toContain('Antes de aprobar');
  q.setQueryData(key, [{...row, journal: null, amount: null, conflict: false}]);
  expect(draw()).toContain('Sin provisión vigente');
  expect(reviewError('LC_COST_COVERAGE', true)).toContain('provisión anterior');
});

test('La consulta usa la empresa y el evento, rechaza datos sin identidad y evita divulgar errores', async () => {
  const signal = new AbortController().signal;
  const db = getRequiredSupabase();
  let reply: unknown = {data: [row]};
  const rpc = spyOn(db, 'rpc').mockImplementation((() => ({ abortSignal: () => reply })) as never);
  try {
    expect(await invoiceHistory(company, event, signal)).toEqual([row]);
    expect(rpc).toHaveBeenCalledWith('erp27_invoice_history', {p_company: company, p_event: event});
    reply = {data: [{...row, source: ''}]};
    await expect(invoiceHistory(company, event, signal)).rejects.toThrow();
    reply = {error: {message: 'privado'}};
    await expect(invoiceHistory(company, event, signal)).rejects.toThrow('acceso contable');
  } finally { rpc.mockRestore(); }
});
