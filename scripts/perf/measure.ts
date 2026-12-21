import { monthSql, sizes } from './month';
import { defaultVaultQuery, vaultBlockSize } from '../../src/shared/vault-query';
import { computeCfdiTotals, filterCfdis } from '../../src/lib/services/cfdi-filter';
import { setApiAuthUser } from '../../src/lib/api/api-helpers';
import { strict as assert } from 'node:assert';

const cloud = process.argv[2] === 'postgres';
const size = Number(process.argv[3]);
const rounds = Number(process.argv[4] || 3);
const company = 'perf_' + size;
assert(sizes.some(s => s === size));
const base = process.env.PERF_LAB === 'optimized' ? 'http://127.0.0.1:56892' : 'http://127.0.0.1:56891';
const auth = process.env.PERF_LOCAL_TOKEN;
if (cloud) assert(auth && (await fetch(base + '/health')).ok);
process.env.VITE_SUPABASE_URL = base;
process.env.VITE_SUPABASE_ANON_KEY = cloud ? auth : '';
process.env.LIBREPAQ_DB_PATH = ':memory:';
process.env.NODE_ENV = 'test';
delete process.env.SUPABASE_JWT_SECRET;
const { api } = await import('../../src/server/api');
const { db, ensureDatabaseInitialized } = await import('../../src/server/db');
if (!cloud) {
  ensureDatabaseInitialized();
  if (process.argv[5] === 'repartido' || process.argv[5] === 'monitor') {
    for (let part = 1; part <= 4; part++) db.exec(monthSql(size, false, part));
  } else db.exec(monthSql(size,false));
  setApiAuthUser({ id: 'perf' });
}
const raw = globalThis.fetch;
let calls = 0, bytes = 0, peak = 0;
const sample = () => { peak = Math.max(peak, process.memoryUsage.rss()); };
globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input), base);
  assert.equal(url.origin, base);
  calls++;
  const result = cloud ? await raw(input, init) : await api.request(url.toString(), init);
  const body = await result.arrayBuffer();
  bytes += body.byteLength;
  sample();
  return new Response(result.status === 204 ? null : body, { headers: result.headers, status: result.status });
}, raw);
const { supabaseCloudApi } = await import('../../src/lib/supabase/supabase-client-facade');
const { localApiClient } = await import('../../src/lib/api/local-client-facade');
const client = cloud ? supabaseCloudApi : localApiClient;
if (cloud && auth) {
  const { getRequiredSupabase } = await import('../../src/lib/supabase');
  const { error } = await getRequiredSupabase().auth.setSession({
    access_token: auth, refresh_token: process.env.PERF_LOCAL_REFRESH || ''
  });
  if (error) throw error;
}

async function vault() {
  if (!process.env.PERF_LEGACY) {
    const summary = await client.getVaultIndex(company, defaultVaultQuery(2026, 10));
    const docs = summary.first ?? await client.getVaultRows(company, summary.ids.slice(0, vaultBlockSize));
    assert.equal(docs.length, Math.min(size, vaultBlockSize));
    assert.equal(summary.ids.length, size);
    return { count: summary.ids.length, totals: summary.totals };
  }
  const docs = await client.getCfdis(company);
  assert.equal(docs.length, size);
  const matches = filterCfdis(docs, 'ALL', 'ALL', '', 'CURRENT', '2026-10');
  return { count: matches.length, totals: computeCfdiTotals(matches) };
}
async function backup() {
  const bundle = await client.exportCompanyBackup(company);
  assert.equal(bundle.company.id, company);
  assert.equal(bundle.cfdis.length, size);
  assert.equal(bundle.polizas.length, size / 10);
  assert(bundle.polizas.every(p => p.movements.length === 2 && p.companyId === company));
  assert(bundle.cfdis.every(c => c.companyId === company && c.xmlRaw.includes('Comprobante')));
  assert.equal(new Set(bundle.cfdis.map(c => c.id)).size, size);
  return Object.keys(bundle).length;
}
const cases = {
  boveda: vault,
  monitor: async () => {
    const firms = (await client.getCompanies()).filter(c => c.id.startsWith('split_' + size + '_'));
    assert.equal(firms.length,4);
    const rows = cloud
      ? await (await import('../../src/lib/supabase/supabase-despacho-monitor-cloud')).fetchDespachoMonitorCloud(firms)
      : await client.fetchDespachoMonitorRows(firms);
    assert.equal(rows.length, firms.length);
    return rows.map(c => [c.companyId,c.pendingCfdisCount,c.monthCfdisCount,c.efosAlertsCount,
      c.ivaNetoAPagar,c.isrNetoAPagar,c.isrRetenidoPorPagar,c.ivaRetenidoPorPagar]).sort();
  },
  repartido: async () => {
    let count = 0;
    const totals: number[] = [];
    for (let part = 1; part <= 4; part++) {
      const id = 'split_' + size + '_' + part;
      if (process.env.PERF_LEGACY) {
        const docs = await client.getCfdis(id);
        assert(docs.every(d => d.companyId === id));
        count += docs.length;
        totals.push(computeCfdiTotals(docs).total);
      } else {
        const result = await client.getVaultIndex(id, defaultVaultQuery(2026,10));
        const docs = result.first ?? await client.getVaultRows(id,result.ids.slice(0,100));
        assert(docs.every(d => d.companyId === id));
        assert(result.ids.every(k => k.startsWith(id + '-')));
        count += result.ids.length;
        totals.push(result.totals.total);
      }
    }
    assert.equal(count,size);
    return { count, totals };
  },
  polizas: async () => {
    if (process.env.PERF_LEGACY) return (await client.getPolizas(company, 2026, 10)).length;
    const index = await client.getJournalIndex(company, { year: 2026, month: 10, from: 10, to: 10,
      kind: 'ALL', origin: 'ALL', min: null, max: null, search: '', target: null });
    const rows = index.first ?? await client.getJournalRows(company, index.ids.slice(0, 50));
    assert.equal(rows.length, Math.min(size / 10, 50));
    assert.equal(index.totals.cargos, size / 10 * 116);
    assert.equal(index.totals.abonos, index.totals.cargos);
    return index.ids.length;
  },
  auxiliar: async () => (await client.getAccountLedger(company, company + '-102', 2026, 10))?.entries.length,
  bancos: async () => (await client.getBankReconciliation(company, company + '-102', 2026, 10)).bookMovements.length,
  cartera: async () => (await client.getCxcCxpAging(company, '2026-10-31')).cxcItems.length,
  reportes: async () => (await client.getReports(company, 2026, 10)).trialBalance.length,
  panel: async () => (await client.getDashboard(company, 2026, 10)).kpis,
  respaldo: backup,
  despacho: async () => (await client.getCompanies()).filter(c => c.id.startsWith('perf_')).length
};
for (let round = 1; round <= rounds; round++) {
  for (const [name, run] of Object.entries(cases)) {
    if (name === 'monitor' && process.argv[5] !== name) continue;
    if (name === 'repartido' && process.argv[5] !== name) continue;
    if (process.argv[5] && !process.argv[5].split(',').includes(name)) continue;
    Bun.gc(true);
    calls = bytes = peak = 0;
    sample();
    const start = performance.now();
    try {
      const result = await run();
      const ms = Math.round((performance.now() - start) * 10) / 10;
      sample();
      console.log(JSON.stringify({ engine: process.argv[2], size, round, name, ms, calls, bytes, peak, result }));
    } catch (err) {
      console.error(name, err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  }
}
db.close();
