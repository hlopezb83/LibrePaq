import { expect, spyOn, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import * as backend from '../src/lib/supabase';
import { startSupportSession, endSupportSession, setSupportActorAllowed } from '../src/lib/support-impersonation';
import { getIntegrationPanel } from '../src/lib/librecarga/admin';

test('búsqueda del superadmin separada del detalle y bloqueada en soporte', async () => {
  const requests: unknown[] = [];
  const local = createClient<Database>('http://127.0.0.1:9', 'laboratorio', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(new URL(String(input)).pathname).toBe('/rest/v1/rpc/lc_admin_panel');
      const payload = JSON.parse(String(init?.body));
      requests.push(payload);
      return Response.json({ summary: {}, items: [], detail: payload.p_company ? { companyId: payload.p_company } : null });
    }, { preconnect: () => {} }) },
  });
  const cloud = spyOn(backend, 'isCloudBackendActive').mockReturnValue(true);
  const client = spyOn(backend, 'getRequiredSupabase').mockReturnValue(local);
  setSupportActorAllowed(true);
  endSupportSession();
  try {
    await getIntegrationPanel('', 'all', 1);
    await getIntegrationPanel('  fab534ed  ', 'all', 1);
    await getIntegrationPanel('', 'all', 1, 'pc_adm_fab534ed');
    startSupportSession({companyId:'pc_adm_fab534ed',companyName:'Operaciones',companyRfc:'ADM010101AA1',ownerEmail:'local@example.invalid'});
    await expect(getIntegrationPanel('fab534ed', 'all', 1)).rejects.toThrow('Modo Soporte');
    expect(requests).toEqual([
      { p_query:'', p_state:'all', p_page:1 },
      { p_query:'fab534ed', p_state:'all', p_page:1 },
      { p_query:'', p_state:'all', p_page:1, p_company:'pc_adm_fab534ed' },
    ]);
  } finally {
    endSupportSession();
    setSupportActorAllowed(null);
    client.mockRestore();
    cloud.mockRestore();
  }
});
