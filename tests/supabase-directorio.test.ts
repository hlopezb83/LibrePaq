import { expect, test, spyOn } from 'bun:test';
import { withLocalQueries } from './supabase-lecturas-locales';
import { getRequiredSupabase } from '../src/lib/supabase';
import { supabaseAdminApi as directory } from '../src/lib/supabase/supabase-admin';
import { supabaseAdminOpsApi as ops } from '../src/lib/supabase/supabase-admin-ops';
import { supabaseAdminEnterpriseApi as pages } from '../src/lib/supabase/supabase-admin-enterprise';

const missing = () => Response.json({ code: 'PGRST202', message: 'No registrado' }, { status: 404 });
const companies = [
  { id: 'a', name: 'ACME', user_id: 'owner', rfc: 'AAA010101AAA', current_period: 11 },
  { id: 'b', name: 'Finanzas', user_id: 'client', rfc: 'BBB010101BBB', current_period: 12 },
  { id: 'c', name: 'Logística', user_id: 'client', rfc: 'CCC010101CCC', current_period: 12 },
];
const profiles = [
  { id: 'owner', email: 'owner@example.invalid', is_superadmin: true },
  { id: 'client', email: 'cliente@example.invalid', full_name: 'Cuenta demo', workspace_name: 'Sucursal' },
];
function localDirectory(url: URL, init?: RequestInit) {
  if (url.pathname.includes('/rpc/')) return missing();
  if (init?.method === 'HEAD') return new Response(null, { headers: { 'content-range': '0-6/7' } });
  const table = url.pathname.split('/').at(-1);
  switch (table) {
    case 'companies': return Response.json(companies.filter(c => !url.searchParams.has('id') ||
      url.searchParams.get('id') === 'eq.' + c.id));
    case 'user_profiles': return Response.json(profiles.filter(p => !url.searchParams.has('id') ||
      url.searchParams.get('id') === 'eq.' + p.id));
    case 'period_locks': return Response.json([{ is_locked: true }]);
    case 'sat_download_requests': return Response.json(['TERMINADA','ACEPTADA','RECHAZADA'].map((estado_solicitud,i) =>
      ({ id: i, company_id:'a', estado_solicitud, codigo_estado_sat: i === 2 ? '5002' : '5000' })));
    case 'admin_audit_logs': return Response.json([
      { id: '1', actor_email: 'local@example.invalid', action: 'REVIEW', target_type: 'company', target_id: 'a' },
    ]);
    case 'fiel_credentials': return Response.json([{ company_id: 'a', valid_to: new Date(Date.now() + 86400000).toISOString() }]);
    default: return Response.json([]);
  }
}

test('el directorio conserva el filtro de e.firma y las páginas en la ruta secundaria', async () => {
  const getUser = spyOn(getRequiredSupabase().auth, 'getUser').mockResolvedValue({ data: { user: {
    id: 'owner', email: 'owner@example.invalid', app_metadata: {}, user_metadata: {}, aud: 'authenticated',
    created_at: '2026-01-01',
  } }, error: null });
  try {
    await withLocalQueries(localDirectory, async () => {
      const signed = await pages.getAdminCompaniesPaginated({ fielFilter: 'WITH_FIEL' });
      expect(signed.items.map(c => c.id)).toEqual(['a']);
      const unsigned = await pages.getAdminCompaniesPaginated({ fielFilter: 'WITHOUT_FIEL', page: 8, pageSize: 1 });
      expect([unsigned.total, unsigned.page, unsigned.items.length]).toEqual([2, 2, 1]);
      expect((await pages.getAdminCompaniesPaginated({ sortBy: 'polizasCount', sortDir: 'asc' })).items[0]?.polizasCount).toBe(7);
      expect((await pages.getAdminCompaniesPaginated({ sortBy: 'cfdisCount' })).items[0]?.cfdisCount).toBe(7);
      const users = await pages.getAdminUsersPaginated({ search: 'sucursal' });
      expect(users.items.map(u => [u.id, u.companiesCount])).toEqual([['client', 2]]);
      const logs = await pages.getAdminAuditLogsPaginated({ search: 'local', action: 'review', targetType: 'company' });
      expect(logs.items.map(l => l.targetId)).toEqual(['a']);
    });
    await withLocalQueries((url, init) => {
      if (url.pathname.endsWith('user_profiles')) return Response.json([]);
      return localDirectory(url, init);
    }, async () => {
      const users = await directory.getAdminUsers();
      expect(users.filter(u => u.id === 'client').map(u => u.companiesCount)).toEqual([2]);
    });
    await withLocalQueries((url, init) => {
      if (url.pathname.endsWith('admin_list_companies_paginated')) {
        const page = Number(JSON.parse(String(init?.body)).p_page);
        return Response.json({ items: [{ id: page === 1 ? 'a':'b', polizasCount: 2, cfdisCount: 3 }], totalPages: 2 });
      }
      return localDirectory(url, init);
    }, async () => {
      const rows = await directory.getAdminCompanies();
      expect(rows.map(r => r.polizasCount)).toEqual([2,2,7]);
    });
  } finally { getUser.mockRestore(); }
});

test('si falta la función de estadísticas se distinguen descargas y bloqueos de periodo', async () => {
  await withLocalQueries(localDirectory, async () => {
    const health = await ops.getAdminSatHealth();
    expect([health.totalRequests7d, health.failedRequests7d, health.pendingRequests7d, health.completedRequests7d])
      .toEqual([3,1,1,1]);
    expect(health.recentRequests[0]?.companyName).toBe('ACME');
    const detail = await ops.getAdminCompanyDetail('a');
    expect([detail.company.id, detail.accountsCount, detail.isCurrentPeriodLocked]).toEqual(['a',7,true]);
  });
});

test('un rechazo explícito en el directorio no consulta tablas alternativas', async () => {
  const calls: string[] = [];
  await withLocalQueries(url => {
    calls.push(url.pathname);
    return Response.json({ message: 'FORBIDDEN' }, { status: 403 });
  }, async () => {
    await expect(pages.getAdminCompaniesPaginated()).rejects.toThrow('FORBIDDEN');
  });
  expect(calls).toEqual(['/rest/v1/rpc/admin_list_companies_paginated']);
});

test('el administrador lee el resumen y conserva el rechazo de la función de administración', async () => {
  const paths: string[] = [];
  await withLocalQueries(url => {
    paths.push(url.pathname);
    if (url.pathname.endsWith('admin_get_platform_summary')) {
      return Response.json({totalCompanies:'2', totalPolizas:'4', satErrors7d:1});
    }
    return Response.json({error:'Rol no autorizado'}, {status:403});
  }, async () => {
    const summary = await directory.getAdminMetrics();
    expect([summary.totalCompanies,summary.totalPolizas,summary.satErrors7d]).toEqual([2,4,1]);
    await expect(pages.setAdminUserRole('usuario','SUPPORT_READONLY')).rejects.toThrow('Rol no autorizado');
    expect(paths).toEqual(['/rest/v1/rpc/admin_get_platform_summary','/functions/v1/admin-ops']);
  });
});
