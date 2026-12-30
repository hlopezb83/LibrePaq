import { expect, test } from 'bun:test';
import { executeDeleteBankStatementLine, executeUnmatchBankLine } from '../src/lib/supabase/supabase-bank-unmatch';
import { withLocalQueries } from './supabase-lecturas-locales';

const line = { company_id: 'demo', account_id: 'banco', ejercicio: 2026, periodo: 10 };
const scope = { companyId: 'demo', accountId: 'banco', lineYear: 2026, linePeriod: 10 };
const remove = 'delete_bank_statement_line_atomic';
const reverse = 'unmatch_bank_group_atomic';
for (const [rpc, action] of [[remove, executeDeleteBankStatementLine], [reverse, executeUnmatchBankLine]] as const) {
  test(rpc + ' respeta la lectura, el periodo y la respuesta atómica sin repetir escrituras', async () => {
    for (const stage of ['absent', 'closed', 'denied', 'ok']) {
      const calls: unknown[] = [];
      await withLocalQueries((url, init) => {
        if (init?.method === 'GET') {
          calls.push(['read', url.searchParams.get('id')]);
          return Response.json(stage === 'absent' ? [] : [line]);
        }
        calls.push([url.pathname.split('/').pop(), JSON.parse(String(init?.body))]);
        return stage === 'denied' ? Response.json({ code: '42501', message: 'Operación denegada' }, { status: 403 })
          : Response.json({ ok: true });
      }, async () => {
        const result = action('linea', { assertPeriodOpen: async (company, year, period) => {
          calls.push([company, year, period]);
          if (stage === 'closed') throw Error('Mes cerrado');
        } });
        if (stage === 'ok') expect(await result).toEqual(scope);
        else await expect(result).rejects.toThrow(stage === 'denied' ? 'Operación denegada' :
          stage === 'closed' ? 'Mes cerrado' : 'Movimiento bancario no encontrado');
        const expected: unknown[] = [['read', 'eq.linea']];
        if (stage !== 'absent') expected.push(['demo', 2026, 10]);
        if (stage === 'denied' || stage === 'ok') expected.push([rpc, { p_company_id: 'demo', p_bank_line_id: 'linea' }]);
        expect(calls).toEqual(expected);
      });
    }
  });
}

test('Si falta la RPC de baja, revalida el periodo, deshace el cruce y solo después borra la línea', async () => {
  const calls: string[] = [];
  await withLocalQueries((url, init) => {
    const name = url.pathname.split('/').pop()!;
    calls.push(init?.method + ' ' + name);
    if (name === remove) return Response.json({ code: 'PGRST202', message: 'Ausente' }, { status: 404 });
    if (name === reverse) return Response.json({ ok: true });
    if (init?.method === 'DELETE') {
      calls.push(String(url.searchParams.get('company_id')), String(url.searchParams.get(name === 'bank_statement_lines' ? 'id' : 'bank_line_id')));
      return new Response(null, { status: 204 });
    }
    return Response.json([line]);
  }, async () => {
    const result = await executeDeleteBankStatementLine('linea', { assertPeriodOpen: async () => { calls.push('abierto'); } });
    expect(result).toEqual(scope);
    expect(calls).toEqual([
      'GET bank_statement_lines', 'abierto', 'POST ' + remove, 'GET bank_statement_lines', 'abierto', 'POST ' + reverse,
      'DELETE bank_statement_matches', 'eq.demo', 'eq.linea', 'DELETE bank_statement_lines', 'eq.demo', 'eq.linea'
    ]);
  });
});
