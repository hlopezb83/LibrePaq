import { expect, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import { APP_SHELL_NAV_ITEMS, companyNavItems } from '../src/components/shell/appShellNavItems';
import { canManageLibreCarga, canOpenLibreCarga } from '../src/lib/librecarga/acceso';
import { mapSupabaseCompany } from '../src/lib/supabase/supabase-mappers';
import { fetchRelatedCfdiOverrides } from '../src/lib/supabase/supabase-cfdi-mappers';
import { buildRelatedCfdiOverridesFromRows } from '../src/shared/engine/auto-poliza-related';

test('el menú normal permanece idéntico al volver de una empresa integrada a otra independiente', () => {
  const roles = ['OWNER', 'SOCIO', 'CONTADOR', 'AUXILIAR', 'CLIENTE', undefined];
  const enabled = mapSupabaseCompany({ id: 'a', librecarga_enabled: true });
  const nav = (company: typeof enabled | null, role?: string, restricted = false) =>
    companyNavItems(canOpenLibreCarga(company, role, restricted));
  expect(APP_SHELL_NAV_ITEMS.map((item) => item.to)).toEqual([
    '/',
    '/add',
    '/polizas',
    '/cuentas',
    '/fiscal-bancos',
    '/reportes',
    '/ajustes',
    '/despacho',
  ]);
  for (const role of roles) {
    expect(canManageLibreCarga(role)).toBe(role === 'OWNER' || role === 'SOCIO');
    const visible = role === 'OWNER' || role === 'SOCIO' || role === 'CONTADOR';
    expect(nav(enabled, role).some((item) => item.to === '/integraciones/librecarga')).toBe(visible);
    expect(nav(enabled, role, true)).toBe(APP_SHELL_NAV_ITEMS);
    expect(nav(null, role)).toBe(APP_SHELL_NAV_ITEMS);
    for (const flag of [undefined, null, 'true', false]) {
      const independent = mapSupabaseCompany({ id: 'b', librecarga_enabled: flag });
      expect(nav(independent, role)).toBe(APP_SHELL_NAV_ITEMS);
    }
  }
});

for (const tipoComprobante of ['P', 'E'] as const) {
  test(
    'consulta fallida de CFDI relacionados de tipo ' + tipoComprobante + ' sólo bloquea el puente',
    async () => {
      let requests = 0;
      const client = createClient('http://127.0.0.1:1', 'local', {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          fetch: Object.assign((input: RequestInfo | URL) => {
            requests++;
            const url = new URL(String(input));
            expect(url.pathname).toBe('/rest/v1/cfdi_documents');
            expect(url.searchParams.get('company_id')).toBe('eq.independiente');
            return Promise.resolve(
              Response.json({ message: 'consulta fallida', code: '42501' }, { status: 403 }),
            );
          }, { preconnect: () => {} }),
        },
      });
      const cfdi = { companyId: 'independiente', tipoComprobante, uuidRelacionado: 'uuid', relatedDocs: [] };
      expect(await fetchRelatedCfdiOverrides(client, cfdi)).toEqual(
        buildRelatedCfdiOverridesFromRows([], tipoComprobante, 1),
      );
      await expect(fetchRelatedCfdiOverrides(client, cfdi, { requireSuccessfulLookup: true })).rejects
        .toThrow('consulta fallida');
      expect(requests).toBe(2);
    },
  );
}
