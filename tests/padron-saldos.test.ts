import { expect, test } from 'bun:test';
import { fetchCompanyMovementSummary } from '../src/lib/supabase/supabase-movement-summary';
import { fetchMonthlyTrendPolizas } from '../src/lib/supabase/supabase-dashboard-trend';
import { fetchLedgerRows } from '../src/lib/supabase/supabase-ledger-queries';
import { fetchPolizasUpToCutoffForBank } from '../src/lib/supabase/supabase-bank-helpers';
import { withLocalQueries } from './supabase-lecturas-locales';

const company = 'saldos-local';
const approval = '(review_status.eq.APROBADA,poliza_en_saldos.eq.true)';
const account = { id: 'banco', code: '102-01-003' };
const doc = { id: 'p1', company_id: company, tipo: 'DIARIO', folio: 1, fecha: '2026-10-01', ejercicio: 2026, periodo: 10 };
const row = { id: 'm1', poliza_id: doc.id, account_id: account.id, account_code: account.code, cargo: 10.01, abono: 0 };
const bank = () => fetchPolizasUpToCutoffForBank(company, 2026, 10, account);
const ledger = () => fetchLedgerRows(company, [account.id], 2026, 9, 10, true);
const summary = () => fetchCompanyMovementSummary(company, 2026);
const trend = () => fetchMonthlyTrendPolizas(company, 2026);
const missingRpc = () => Response.json({ code: 'PGRST202', message: 'RPC ausente' }, { status: 404 });

test('El auxiliar y la conciliación aplican la regla del padrón en el servidor, con empresa, cuenta y corte', async () => {
  const queries: URL[] = [];
  await withLocalQueries(url => {
    queries.push(url);
    return Response.json(url.pathname.endsWith('/polizas')
      ? [{ ...doc, poliza_movements: [row] }]
      : [{ ...row, polizas: doc }]);
  }, async () => {
    expect(await bank()).toMatchObject([{ id: doc.id, movements: [{ id: row.id, cargo: 10.01 }] }]);
    expect(await ledger()).toMatchObject([{ id: row.id, cargo: 10.01 }]);
  });
  expect(queries).toHaveLength(2);
  const cutoff = queries[0]!.searchParams;
  expect(cutoff.getAll('or')).toContain(approval);
  expect(cutoff.get('company_id')).toBe('eq.' + company);
  expect(cutoff.get('poliza_movements.account_id')).toBe('eq.' + account.id);
  expect(cutoff.has('poliza_movements.or')).toBe(false);
  expect(cutoff.get('or')).toContain('periodo.lte.10');
  const range = queries[1]!.searchParams;
  expect(range.get('polizas.or')).toBe(approval);
  expect(range.get('polizas.company_id')).toBe('eq.' + company);
  expect(range.get('select')).toContain('polizas!inner');
  expect(range.getAll('polizas.periodo')).toEqual(['gte.9', 'lte.10']);
  expect(range.get('account_id')).toBe('in.(' + account.id + ')');
  expect(range.has('or')).toBe(false);
});

test('Sin RPC de resumen o tendencia, el respaldo conserva el criterio de aprobación en todas las páginas', async () => {
  const queries: URL[] = [];
  const page = Array.from({ length: 1000 }, () => ({
    ...row, polizas: doc, accounts: { type: 'INGRESOS', code: '401-01-001' }
  }));
  await withLocalQueries(url => {
    if (url.pathname.includes('/rpc/')) return missingRpc();
    queries.push(url);
    return Response.json(url.searchParams.get('offset') === '1000' || queries.length > 4 ? [] : page);
  }, async () => {
    expect(await summary()).toHaveLength(1000);
    expect((await trend())[0]?.poliza_movements).toHaveLength(1000);
  });
  expect(queries).toHaveLength(4);
  for (const { searchParams: q } of queries) {
    expect(q.get('polizas.or')).toBe(approval);
    expect(q.get('polizas.company_id')).toBe('eq.' + company);
    expect(q.get('select')).toContain('polizas!inner');
  }
});

test('Un error al comprobar aprobación detiene la consulta sin repetirla sin filtro', async () => {
  const requests: URL[] = [];
  await withLocalQueries(url => {
    if (url.pathname.includes('/rpc/')) return missingRpc();
    requests.push(url);
    return Response.json({ code: '42501', message: 'Acceso denegado al padrón' }, { status: 403 });
  }, async () => {
    for (const read of [bank, ledger, summary, trend]) {
      await expect(read()).rejects.toThrow('Acceso denegado al padrón');
    }
  });
  expect(requests).toHaveLength(4);
});
