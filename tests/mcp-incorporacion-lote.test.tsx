import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import * as companyContext from '../src/context/CompanyContext';
import * as bankReview from '../src/lib/bank-review';
import * as inbox from '../src/lib/librecarga/recepcion-bancaria';
import * as statements from '../src/lib/librecarga/estados';
import { McpIncorporacionLote } from '../src/views/librecarga/McpIncorporacionLote';
import { company as exampleCompany } from './fiscal-bancos-escenarios';
import { screenState } from './fiscal-bancos-render';
import { conPantalla } from './piloto-dom';
import { button, visible } from './recepcion-bancaria-datos';

import { afterEach, expect, spyOn, test } from 'bun:test';
import * as mcp from '../src/lib/librecarga/mcp';
import {
  approveIncorporations, incorporationPeriods, matchesOriginal, readyToIncorporate,
  type IncorporationChoice, type IncorporationResult,
} from '../src/lib/librecarga/mcp-incorporaciones';

const company = 'example';
const bankId = '00000000-0000-4000-8000-000000000001';
const support = 'sha256:' + 'b'.repeat(64);
const start = '2026-09-01';
const end = '2026-09-30';
const expire = '2099-10-01T00:00:00Z';

function choice(no: number): IncorporationChoice {
  const id = '00000000-0000-4000-8000-00000000000' + no;
  return {
    document: {
      company, id, version: 3, support, from: start, to: end, count: 3, currency: 'USD',
      opening: 10, closing: 20, status: 'verified', receivedAt: '2026-10-01T00:00:00Z',
      objectName: bankId + '/' + id + '/' + support.slice(7) + '.pdf', bankId,
      bank: 'BBVA', last4: '8753', accountId: 'account', accountCode: '102-01-001',
      canImport: true, hasMapping: true, integrated: false, posted: 0,
    },
    request: {
      id, version: '00000000-0000-4000-8000-000000000007', expiresAt: expire, receipt: null, current: null,
      error: null, changed: false, snapshot: {
        intent: 'incorporate', bank: 'BBVA', last4: '8753', count: 3, currency: 'USD',
        date: start, until: end, year: 2026, month: 9, opening: '10', closing: '20', deposits: '12', charges: '2',
        receipt: { id, version: 3, support }, bankId: 'account', bankCode: '102-01-001',
      },
    },
  };
}
function approve({ request }: IncorporationChoice): mcp.McpReceipt {
  return {
    id: request.id, version: request.version, intent: 'incorporate', decision: 'approve',
    at: '2027-01-02T00:00:00Z', actor: bankId, journal: null, statementId: request.snapshot.receipt.id,
    accountCode: request.snapshot.bankCode, count: request.snapshot.count,
  };
}

const spies: { mockRestore(): void }[] = [];
afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

test('el intervalo de meses es explícito, inclusivo y conserva los años', () => {
  expect(incorporationPeriods(company, '2026-12', '2027-02')).toEqual([
    { company, year: 2026, month: 12 }, { company, year: 2027, month: 1 }, { company, year: 2027, month: 2 },
  ]);
  expect(incorporationPeriods(company, '2026-01', '2027-01')).toEqual([]);
  expect(incorporationPeriods(company, '2026-02', '2026-01')).toEqual([]);
  expect(incorporationPeriods(company, '2026-00', '2026-01')).toEqual([]);
});

test('una propuesta con el mismo estado no sustituye la versión, huella ni el auxiliar revisados', () => {
  const { request, document } = choice(2);
  expect(matchesOriginal(request, document)).toBe(true);
  expect(readyToIncorporate({ request, document })).toBe(true);
  expect(matchesOriginal(request, { ...document, version: 4 })).toBe(false);
  expect(matchesOriginal(request, { ...document, support: 'sha256:' + 'a'.repeat(64) })).toBe(false);
  expect(matchesOriginal(request, { ...document, accountId: 'different-account' })).toBe(false);
  expect(readyToIncorporate({ request, document: { ...document, integrated: true } })).toBe(false);
  expect(readyToIncorporate({ request: { ...request, changed: true }, document })).toBe(false);
  expect(readyToIncorporate({ request, document }, Date.parse(expire))).toBe(false);
});

test('un original distinto bloquea sólo su fila y una respuesta perdida recupera su acuse sin repetir la escritura', async () => {
  const [stale, lost, good] = [choice(2), choice(3), choice(4)];
  const recover = approve(lost);
  const reads: string[] = [];
  const writes: string[] = [];
  spies.push(spyOn(mcp, 'mcpDetail').mockImplementation(async (_, id) => {
    reads.push(id);
    if (id === stale.request.id) return { ...stale.request, changed: true };
    if (id === lost.request.id) return { ...lost.request, receipt: writes.includes(id) ? recover : null };
    return good.request;
  }));
  spies.push(spyOn(mcp, 'mcpDecide').mockImplementation(async (_, request) => {
    writes.push(request.id);
    if (request.id === lost.request.id) throw Error('Se perdió la respuesta.');
    return approve(good);
  }));
  const results: IncorporationResult[] = [];
  await approveIncorporations(company, [stale, lost, good], new AbortController().signal, r => results.push(r));
  expect(writes).toEqual([lost.request.id, good.request.id]);
  expect(reads).toEqual([stale.request.id, lost.request.id, lost.request.id, good.request.id]);
  expect(results).toEqual([
    { id: stale.request.id, error: mcp.requestError('MCP_VERSION') },
    { id: lost.request.id, receipt: recover },
    { id: good.request.id, receipt: approve(good) },
  ]);
});


test('la bandeja filtra originales, coteja sus PDF y confirma únicamente los estados revisados', async () => {
  const september = choice(2);
  const october = choice(3);
  october.document.from = october.request.snapshot.date = '2026-10-01';
  october.document.to = october.request.snapshot.until = '2026-10-31';
  october.request.snapshot.month = 10;
  const missing = choice(4);
  missing.document.bankId = '00000000-0000-4000-8000-000000000008';
  missing.document.bank = 'BASE';
  missing.document.last4 = '4500';
  missing.document.accountCode = '102-01-040';
  const otherVersion = { ...september.document, version: 2 };
  const context = { company, actor: bankId };
  const firm = { ...exampleCompany, id: company, currentYear: 2026, currentPeriod: 9 };
  const requests = [september, october].map(({ document, request }) => ({
    id: request.id, expiresAt: request.expiresAt, intent: 'incorporate' as const, bankCode: request.snapshot.bankCode,
    date: document.from, decision: null,
  }));
  const actualRequests = new Map([september, october].map(c => [c.request.id, c.request]));
  const applied: string[] = [];
  const pdf = new Blob(['%PDF documento verificado'], { type: 'application/pdf' });
  spies.push(
    spyOn(companyContext, 'useOptionalCompany').mockReturnValue({
      ...screenState(() => companyContext.useCompany()), activeCompany: firm, activeCompanyId: company,
    }),
    spyOn(bankReview, 'checkReviewMode').mockReturnValue(true),
    spyOn(bankReview, 'reviewAccess').mockResolvedValue({ bank: true, review: true, legacy: false }),
    spyOn(inbox, 'receivedStatements').mockImplementation(async ({month}) => {
      if (month === 9) {
        return [[{ ...september.document, integrated: applied.includes(september.request.id) }, otherVersion], [missing.document]];
      }
      if (month === 10) return [[october.document]];
      throw Error('Mes no disponible');
    }),
    spyOn(statements, 'statementPdf').mockResolvedValue(pdf),
    spyOn(mcp, 'mcpDetail').mockImplementation(async (_, id) => {
      const request = actualRequests.get(id);
      if (!request) throw Error('Solicitud inexistente');
      return request;
    }),
    spyOn(mcp, 'mcpDecide').mockImplementation(async (currentCompany, request) => {
      expect(currentCompany).toBe(company);
      const target = request.id === september.request.id ? september : october;
      expect(request.version).toBe(target.request.version);
      applied.push(request.id);
      if (target === october) throw Error('No se confirmó octubre');
      const receipt = approve(september);
      actualRequests.set(request.id, { ...september.request, receipt });
      return receipt;
    }),
  );

  await conPantalla(async p => {
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ['/'] }) });
    const view = (unavailable = false) =>
      <RouterContextProvider router={router}>
        <McpIncorporacionLote context={context} requests={requests} unavailable={unavailable}/>
      </RouterContextProvider>;
    await p.render(view());
    expect(p.root.querySelectorAll('article')).toHaveLength(0);
    await p.click(button(p, 'Revisar en lote'));
    await visible(p, '4500');
    expect(p.root.querySelectorAll('article')).toHaveLength(2);
    expect(p.root.textContent).toContain('Saldo inicial');
    expect(p.root.textContent).toContain('Huella del PDF');
    expect(p.root.textContent).toContain('estado ' + missing.document.id);
    expect(p.root.textContent).toContain('Revisar en Estados bancarios');
    expect(button(p, 'Selecciona extractos revisados').disabled).toBe(true);
    const months = p.root.querySelectorAll('input[type="month"]');
    const until = months.item(1);
    await p.cambiar(until, '2026-08');
    await visible(p, 'Elige un intervalo válido');
    expect(p.root.querySelectorAll('article')).toHaveLength(0);
    await p.cambiar(until, '2026-10');
    await p.esperar(() => p.root.querySelectorAll('input[type="checkbox"]').length === 2);
    const filter = p.root.querySelector('select')!;
    await p.cambiar(filter, missing.document.bankId);
    expect(p.root.querySelectorAll('article')).toHaveLength(1);
    expect(button(p, 'Selecciona extractos revisados').disabled).toBe(true);
    await p.cambiar(filter, september.document.bankId);
    await p.esperar(() => p.root.querySelectorAll('input[type="checkbox"]').length === 2);
    expect([...p.root.querySelectorAll('article')].every(article => !article.textContent?.includes('4500'))).toBe(true);
    const sep = p.root.querySelector('article')!;
    const supportButton = sep.querySelector('button')!;
    expect(supportButton.textContent).toBe('Ver soporte bancario');
    await p.click(supportButton);
    await visible(p, 'Descargar original');
    await p.click(button(p, 'Ocultar soporte'));
    const boxes = p.root.querySelectorAll('input[type="checkbox"]');
    await p.click(boxes.item(0));
    await p.click(boxes.item(0));
    expect(button(p, 'Selecciona extractos revisados').disabled).toBe(true);
    await p.click(boxes.item(0));
    await p.click(boxes.item(1));
    await p.render(view(true));
    expect(button(p, 'Confirmar incorporación · 2').disabled).toBe(true);
    await p.render(view());
    await p.click(button(p, 'Confirmar incorporación · 2'));
    await visible(p, 'Ver acuse');
    await visible(p, 'Consultar solicitud');
    expect(p.root.textContent).toContain('Incorporado · 3 movimientos · Auxiliar 102-01-001');
    expect(applied).toEqual([september.request.id, october.request.id]);
    await p.click(button(p, 'Actualizar extractos'));
    await p.esperar(() => p.root.querySelectorAll('article').length === 1);
    expect(applied).toHaveLength(2);
    await p.cambiar(until, '2026-11');
    await visible(p, 'No se pudieron consultar los extractos');
    expect(p.root.textContent).toContain('Ver acuse');
    await p.click(button(p, 'Ocultar extractos'));
    expect(p.root.querySelector('select')).toBeNull();
  });
});

test('si el acuse ya existe o si se abandona la selección, no se vuelve a aprobar', async () => {
  const first = choice(2);
  const second = choice(3);
  const receipt = approve(first);
  const controller = new AbortController();
  const reads = spyOn(mcp, 'mcpDetail').mockResolvedValue({ ...first.request, receipt });
  const writes = spyOn(mcp, 'mcpDecide').mockRejectedValue(Error('No corresponde aprobar otra vez.'));
  spies.push(reads, writes);
  const results: IncorporationResult[] = [];
  await approveIncorporations(company, [first, second], controller.signal, result => {
    results.push(result);
    controller.abort();
  });
  expect(results).toEqual([{ id: first.request.id, receipt }]);
  expect(reads).toHaveBeenCalledTimes(1);
  expect(writes).not.toHaveBeenCalled();
});
