import { test, expect } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { guestDemoApi } from '../src/lib/sandbox/guest-demo-api';
import { loadDashboardSummary } from '../src/views/dashboard/loadDashboardSummary';

test('El tablero comparte una lectura fiscal, respeta invalidaciones y descarta respuestas tardías o ajenas', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300_000 } } });
  const control = new AbortController();
  const c = (await guestDemoApi.getCompanies())[0]!;
  const year = c.currentYear, month = c.currentPeriod;
  const key = ['fiscal-workpaper', c.id, year, month];
  const paper = await guestDemoApi.getFiscalWorkpaper(c.id, year, month);
  const data = await guestDemoApi.getDashboard(c.id, year, month);
  const run = (value = paper) => loadDashboardSummary(client, control.signal, c.id, year, month,
    async () => ({ ...data, fiscalWorkpaper: value }));
  try {
    await run({ ...paper, company: { ...c, id: 'otra' } });
    await run({ ...paper, periodo: month + 1 });
    expect(client.getQueryData(key)).toBeUndefined();
    expect(await run()).toEqual(data);
    expect(client.getQueryData(key)).toEqual(paper);
    let reads = 0;
    const request = () => client.fetchQuery({ queryKey: key, queryFn: async () => { reads++; return paper; } });
    await request();
    expect(reads).toBe(0);
    await client.invalidateQueries({ queryKey: ['fiscal-workpaper', c.id] });
    await run();
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    await request();
    expect(reads).toBe(1);
    const pending = run();
    client.setQueryData(key, { ...paper, periodo: 13 });
    await pending;
    expect(client.getQueryData(key)).toMatchObject({ periodo: 13 });
    client.clear();
    control.abort();
    await run();
    expect(client.getQueryData(key)).toBeUndefined();
  } finally {
    client.clear();
  }
});
