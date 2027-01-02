import { expect, spyOn, test } from 'bun:test';
import * as support from '../src/views/librecarga/Soporte';
import { createClient } from '@supabase/supabase-js';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button } from '../src/components/ui';
import type { Database } from '../src/lib/database.types';
import { historyReport, type HistoryRow } from '../src/lib/librecarga/historico';
import { Workspace } from '../src/views/LibreCargaView';
import { Historico } from '../src/views/librecarga/Historico';
import { company } from './fiscal-bancos-escenarios';
import { controls } from './fiscal-bancos-elementos';
import { exercise } from './fiscal-bancos-transiciones';

const co = company.id;
const uuid = 'A0000000-0000-4000-8000-000000000001';
const key = ['lc', co, 'history', 2026, 0, 'all', 0, ''];
const row: HistoryRow = {
  id: 's1', status: 'blocked', kind: 'sale', version: 2, date: '2026-01-09', reference: 'F-002',
  category: 'candidate', candidates: [uuid], candidateCount: 1, reason: 'Falta UUID',
  activeUses: 0, cancelledUses: 0,
  uuid: null, sat: null, verified: null, checkedAt: null, confirmed: null, xml: 'none',
  journalType: null, journalFolio: null,
};

function render(rows?: HistoryRow[], id = co) {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  if (rows) client.setQueryData(key, { rows, total: rows.length, uniqueUuids: 1, counts: { candidate: 1 } });
  try {
    return renderToStaticMarkup(<QueryClientProvider client={client}>
      <Historico company={id} year={2026} />
    </QueryClientProvider>);
  } finally { client.clear(); }
}

test('el histórico permite llegar al origen y distingue un error de una consulta sin resultados', async () => {
  const link = spyOn(support,'originLink').mockReturnValue('http://localhost/contabilidad/librepaq?evento=s1');
  try {
    const html = render([row]);
    expect(html).toContain('Abrir F-002 en LibreCarga en otra pestaña');
    expect(html).toContain('evento=s1');
  } finally { link.mockRestore(); }
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  await client.prefetchQuery({ queryKey:key, queryFn:async()=>{throw Error('sin conexión');} });
  const failed = renderToStaticMarkup(<QueryClientProvider client={client}>
    <Historico company={co} year={2026}/>
  </QueryClientProvider>);
  expect(failed).toContain('Vuelve a pulsar Consultar');
  client.clear();
});

test('el cruce distingue el candidato, la evidencia fiscal y el estado no verificado sin aprobar', () => {
  const conflict = render([{ ...row, sat: 'VIGENTE', verified: 'CANCELADO', checkedAt: '2026-11-05T00:00:00Z' }]);
  expect(conflict).toContain('La Bóveda y la última verificación del SAT difieren');
  expect(conflict).not.toContain('Aprobar');
  expect(render()).toContain('Comparando documentos');
  expect(render([])).toContain('Sin registros para este filtro');
  expect(render([row], 'otra')).not.toContain('F-002');
  const html = render([row, {
    ...row, id: 's2', confirmed: true, category: 'cancellation_conflict', kind: 'rep', sat: 'VIGENTE',
    activeUses: 1, cancelledUses: 2,
    uuid, journalType: 'DIARIO', journalFolio: 5, candidates: [], candidateCount: 0, xml: 'different',
  }, {
    ...row, id: 's3', confirmed: false, category: 'ambiguous', candidateCount: 4, sat: 'VIGENTE',
    verified: 'VIGENTE', checkedAt: '2026-01-10T00:00:00Z',
  }, {
    ...row, id: null, uuid, kind: null, category: 'vault_only', status: null, xml: 'vault',
  }]);
  for (const phrase of ['F-002', 'Posible CFDI por folio (1)', 'Falta UUID', uuid, 'Baja por verificar',
    'relación 04', 'La papelera', 'Origen confirmó la baja fiscal', 'Verificación SAT · VIGENTE · 2026-01-10',
    'UUID compartido', '1 fuente activa y 2 de baja', '1 UUID distinto', 'Sin verificación SAT registrada', 'DIARIO 5',
    'Consulta los demás', 'El XML difiere', 'Solo en Bóveda']) {
    expect(html).toContain(phrase);
  }
  expect(html).not.toContain('Aprobar');
});

test('el histórico distingue el formato XML del diagnóstico fiscal', () => {
  const html = render([{ ...row, kind: 'rep', category: 'mismatch', xml: 'equivalent' }]);
  expect(html).toContain('Mismo XML con distinto formato');
  expect(html).toContain('Diferencias fiscales o de póliza');
});

type Control = { onChange: (e: { target: { value: string } }) => void; onSubmit: (e: { preventDefault: () => void }) => void };
function fields(tree: ReactNode, tag: string): Control[] {
  const matches: Control[] = [];
  Children.forEach(tree, node => {
    if (!isValidElement<Control & { children?: ReactNode }>(node)) return;
    if (node.type === tag) matches.push(node.props);
    matches.push(...fields(node.props.children, tag));
  });
  return matches;
}

test('pestaña, periodo y búsqueda aislada por empresa y ejercicio', () => {
  const views = exercise(() => Workspace({ company, manage: false }), [
    tree => controls(tree, Button).find(button => button.children === 'Histórico')!.onClick!({} as React.MouseEvent<HTMLButtonElement>),
  ]);
  expect(controls(views[1], Historico)).toContainEqual({ company: co, year: company.currentYear });
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  client.setQueryData([...key.slice(0, 4), 2, 'candidate', 0, 'F-002'], { rows: [row], total: 1, uniqueUuids: 0, counts: { candidate: 1 } });
  const snapshots = exercise(() => Historico({ company: co, year: 2026 }), [
    tree => fields(tree, 'select')[0]!.onChange({ target: { value: '2' } }),
    tree => fields(tree, 'select')[1]!.onChange({ target: { value: 'candidate' } }),
    tree => fields(tree, 'input')[0]!.onChange({ target: { value: ' F-002 ' } }),
    tree => fields(tree, 'form')[0]!.onSubmit({ preventDefault: () => {} }),
  ], client);
  expect(renderToStaticMarkup(snapshots[4])).toContain('Búsqueda «F-002»');
});

test('la RPC recibe empresa, filtros, página y texto, y distingue una denegación de una consulta vacía', async () => {
  const params = { p_company: co, p_year: 2026, p_month: 2, p_filter: 'candidate', p_page: 0, p_search: 'F-002' } as const;
  const db = createClient<Database>('http://127.0.0.1:9', 'prueba', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(new URL(String(input)).pathname).toBe('/rest/v1/rpc/lc_history_report');
      const args = JSON.parse(String(init?.body));
      if (args.p_company !== co) return Response.json({ message: 'Sin permiso' }, { status: 403 });
      expect(args).toEqual(params);
      return Response.json({ rows: [row], total: 1, uniqueUuids: 0, counts: { candidate: 1 } });
    }, { preconnect: () => {} }) },
  });
  expect((await historyReport(params, db)).rows).toEqual([row]);
  await expect(historyReport({ ...params, p_company: 'otra' }, db)).rejects.toThrow('Sin permiso');
});
