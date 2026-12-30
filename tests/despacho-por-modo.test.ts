import { expect, spyOn, test } from 'bun:test';
import { localApiClient as local, type LibrePaqDataClient } from '../src/lib/api-client';
import { guestDemoApi as demo } from '../src/lib/sandbox/guest-demo-api';
import { getGuestDemoState, resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { getRequiredSupabase } from '../src/lib/supabase';
import { supabaseCloudApi as cloud } from '../src/lib/supabase/supabase-client-facade';
import { withLocalQueries } from './supabase-lecturas-locales';

test('El alta del despacho sólo actualiza el perfil en nube y conserva el orden de las dos escrituras', async () => {
  const input = { userId: 'actor', workspaceId: 'empresa', workspaceName: 'Despacho de prueba' };
  const attrs = { workspace_id: 'empresa', workspace_name: 'Despacho de prueba', acquisition_source: 'organic_or_direct',
    gclid: null, utm_campaign: null, utm_term: null };
  const calls: unknown[] = [];
  const auth = spyOn(getRequiredSupabase().auth, 'updateUser').mockImplementation(async payload => {
    calls.push(payload.data);
    return { data: { user: { id: input.userId, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01' } }, error: null };
  });
  try {
    await withLocalQueries((url, init) => {
      calls.push([url.pathname, url.searchParams.get('id'), init?.method, JSON.parse(String(init?.body))]);
      return new Response(null, { status: 204 });
    }, async () => {
      await local.updateUserProfileWorkspace(input);
      const guest: LibrePaqDataClient = demo;
      await guest.updateUserProfileWorkspace(input);
      expect(calls).toEqual([]);
      await cloud.updateUserProfileWorkspace(input);
      expect(calls).toEqual([{ ...attrs, workspace_created_at: expect.any(String) }, ['/rest/v1/user_profiles', 'eq.actor', 'PATCH', attrs]]);
      auth.mockRejectedValueOnce(Error('Sin conexión'));
      await cloud.updateUserProfileWorkspace(input);
      expect(calls).toHaveLength(2);
    });
  } finally { auth.mockRestore(); }
});

test('El monitor del despacho no consulta una lista vacía y conserva la empresa y el periodo en demo', async () => {
  resetGuestDemoState();
  const network = spyOn(globalThis, 'fetch').mockRejectedValue(Error('No debe consultar la red'));
  try {
    for (const client of [local, cloud, demo]) expect(await client.fetchDespachoMonitorRows([])).toEqual([]);
    const companies = getGuestDemoState().companies.slice(0, 2).reverse();
    const rows = await demo.fetchDespachoMonitorRows(companies);
    expect(rows.map(r => [r.companyId, r.rfc, r.ejercicio, r.periodo, r.periodLockStatus])).toEqual(
      companies.map(c => [c.id, c.rfc, c.currentYear, c.currentPeriod, 'ABIERTO']));
    expect(network).not.toHaveBeenCalled();
  } finally { network.mockRestore(); resetGuestDemoState(); }
});

test('El monitor local obtiene los conteos por empresa aun si faltan la FIEL y los cálculos fiscales', async () => {
  const company = getGuestDemoState().companies[0]!;
  const requests: string[] = [];
  const network = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    if (url.includes('/workspace/monitor?')) return Response.json({ total: 10, pending: 7 });
    if (url.includes('/accounts?')) return Response.json([]);
    return Response.json({ error: 'No disponible' }, { status: 503 });
  }, { preconnect: () => {} }));
  try {
    const rows = await local.fetchDespachoMonitorRows([company]);
    expect(rows).toMatchObject([{ companyId: company.id, pendingCfdisCount: 7, pendingBankLinesCount: 0,
      periodLockStatus: 'ABIERTO', dia17Ready: false, fielStatus: 'SIN_FIEL' }]);
    expect(requests.filter(url => url.includes('/workspace/monitor?'))).toEqual(['/api/workspace/monitor?companyId=' + company.id]);
  } finally { network.mockRestore(); resetGuestDemoState(); }
});
