import { expect, spyOn, test } from 'bun:test';
import { GUEST_DEMO_USER } from '../src/context/authHelpers';
import { useWorkspaceInvitesAndAttribution } from '../src/context/useWorkspaceInvitesAndAttribution';
import { workspaceMembersApi } from '../src/lib/api/workspace-members.api';
import { supabaseWorkspaceMembers } from '../src/lib/supabase/supabase-workspace-members';
import { isCloudBackendActive } from '../src/lib/supabase';
import { exercise } from './fiscal-bancos-transiciones';
import { fiscalClient } from './fiscal-bancos-escenarios';

test('La sesión espera a sus propias invitaciones antes de decidir el acceso a Despacho', async () => {
  const client = fiscalClient();
  const accept = spyOn(isCloudBackendActive() ? supabaseWorkspaceMembers : workspaceMembersApi, 'acceptPendingInvites');
  const invalidate = spyOn(client, 'invalidateQueries');
  const current = { ...GUEST_DEMO_USER, id: 'local-persona', email: 'owner@example.test',
    user_metadata: { workspace_id: 'local-despacho', is_guest: false } };
  function probe(user: typeof current | null, change = false) {
    let active = user;
    return exercise(() => useWorkspaceInvitesAndAttribution({
      user: active, isOwner: false, isSupportImpersonation: false, hasAdminAccess: false,
      defaultWorkspaceName: 'Prueba', userScope: active?.id ?? 'demo'
    }), [() => { if (change) active = current; }], client, deps => deps.includes(user));
  }
  try {
    const guest = { ...current, id: 'demo-local', user_metadata: { ...current.user_metadata, is_guest: true } };
    expect(probe(null).at(-1)).toBe(false);
    expect(probe(guest).at(-1)).toBe(true);
    expect(probe(guest, true).at(-1)).toBe(false);
    expect(accept).not.toHaveBeenCalled();
    accept.mockResolvedValueOnce({ acceptedCount: 1 });
    expect(probe(current).at(-1)).toBe(false);
    expect(accept).toHaveBeenCalledTimes(1);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['companies', current.id] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['effective-company-role'] });
    accept.mockRejectedValueOnce(new Error('Sin conexión'));
    expect(probe(current).at(-1)).toBe(false);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(invalidate).toHaveBeenCalledTimes(2);
  } finally {
    accept.mockRestore();
    invalidate.mockRestore();
    client.clear();
  }
});
