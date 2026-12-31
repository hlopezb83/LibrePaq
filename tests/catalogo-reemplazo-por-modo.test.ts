import { expect, test } from 'bun:test';
import { withBooks } from './repositorios-escenarios';
import { getAccounts } from '../src/server/repositories/accounts.repo';
import { replaceCompanyCatalogAtomic } from '../src/server/repositories/accounts-catalog-replace';
import { setPeriodLock } from '../src/server/repositories/period-locks.repo';
import { buildAtomicReplaceCatalogPayload, replaceCompanyCatalogInSupabase } from '../src/lib/supabase/supabase-catalog-replace';
import { getRequiredSupabase } from '../src/lib/supabase';
import { withLocalQueries } from './supabase-lecturas-locales';

const rows = [
  { code: '102', name: 'Bancos', isAffectable: true },
  { code: '102-01', name: 'Moneda nacional', parentCode: '102' },
  { code: '102-01-001', name: 'Principal', parentCode: '102-01' },
  { code: ' 102-01-001 ', name: ' Dólares ', parentCode: '102-01', currency: 'USD' as const, initialBalance: 7.126 },
  { code: '201', name: 'Proveedores', level: 1, isAffectable: false },
  { code: '', name: 'Ignorada' }
];
const expected = [
  { code: '102', name: 'Bancos', level: 1, type: 'ACTIVO', nature: 'DEUDORA', isAffectable: false, currency: 'MXN' },
  { code: '102-01', parentCode: '102', level: 2, isAffectable: false },
  { code: '102-01-001', parentCode: '102-01', level: 3, name: 'Dólares', currency: 'USD', initialBalance: 7.13, isAffectable: true },
  { code: '201', type: 'PASIVO', nature: 'ACREEDORA', isAffectable: false }
];

test('Reemplazo local respeta el cierre de otro mes y no deja un catálogo parcial', () => withBooks(company => {
  const { id } = company;
  const before = getAccounts(id);
  setPeriodLock(id, 2026, 2, true);
  expect(() => replaceCompanyCatalogAtomic(id, rows)).toThrow(/candado|cerrado/i);
  expect(getAccounts(id)).toEqual(before);
  setPeriodLock(id, 2026, 2, false);
  expect(() => replaceCompanyCatalogAtomic(id, rows.slice(1))).toThrow();
  expect(getAccounts(id)).toEqual(before);
  expect(replaceCompanyCatalogAtomic(id, rows)).toEqual({ importedCount: 4, updatedCount: 0 });
  expect(getAccounts(id)).toMatchObject(expected);
}));

test('Reemplazo en nube conserva identificadores, orden de alta y última versión de un duplicado', async () => {
  const company = 'empresa';
  const input = [{ ...rows[0]!, id: 'banco' }, ...rows.slice(1)];
  const payload = buildAtomicReplaceCatalogPayload(company, input);
  expect(payload).toMatchObject(expected);
  expect(payload.map(item => item.id)).toEqual(['banco', 'empresa_102-01', 'empresa_102-01-001', 'empresa_201']);
  expect(() => buildAtomicReplaceCatalogPayload(company, rows.slice(1))).toThrow('Jerarquía');
  for (const locked of [true, false]) {
    const writes: unknown[] = [];
    await withLocalQueries((url, init) => {
      if (init?.method === 'GET') return Response.json(locked ? [{ ejercicio: 2026, periodo: 2 }] : []);
      writes.push([url.pathname, JSON.parse(String(init?.body))]);
      return Response.json(4);
    }, async () => {
      const run = replaceCompanyCatalogInSupabase(getRequiredSupabase(), company, input);
      if (locked) await expect(run).rejects.toThrow('CERRADO');
      else expect(await run).toEqual({ importedCount: 4, updatedCount: 0 });
      expect(writes).toEqual(locked ? [] : [['/rest/v1/rpc/replace_company_catalog_atomic', { p_company_id: company, p_accounts: payload }]]);
    });
  }
});
