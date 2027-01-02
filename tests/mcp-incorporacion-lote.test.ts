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
