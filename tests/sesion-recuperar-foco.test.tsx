import * as React from 'react';
import { expect, spyOn, test } from 'bun:test';
import { QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthProvider } from '../src/context/AuthContext';
import * as auth from '../src/lib/cloud-auth';
import * as actor from '../src/lib/support-impersonation';
import * as api from '../src/lib/api/api-helpers';
import { fiscalClient } from './fiscal-bancos-escenarios';

function session(id: string): auth.CloudAuthSession {
  return { user: { id, email: id + '@example.invalid', user_metadata: {}, app_metadata: {}, aud: '', created_at: '' },
    access_token: '', refresh_token: '', expires_in: 3600, token_type: 'bearer' };
}

test('Recuperar foco conserva el acceso validado y descarta verificaciones tardías de otra cuenta', async () => {
  const client = fiscalClient();
  const effects: React.EffectCallback[] = [];
  const hook = spyOn(React, 'useEffect').mockImplementation((callback, deps) => {
    if (deps?.length === 3 && deps[0] === client) effects.push(callback);
  });
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const provider = spyOn(auth, 'isCloudAuthClientAvailable').mockReturnValue(true);
  const cache = spyOn(auth, 'clearCloudFielClientState').mockImplementation(() => {});
  const initial = spyOn(auth, 'getCloudAuthSession').mockResolvedValue(session('uno'));
  const sub = spyOn(auth, 'subscribeCloudAuthStateChange').mockReturnValue({ unsubscribe: () => {} });
  const check = spyOn(auth, 'fetchCloudUserAccessRow').mockResolvedValue({ platform_role: 'SUPERADMIN' });
  const logout = spyOn(auth, 'signOutCloudSession').mockResolvedValue(undefined);
  const support = spyOn(actor, 'setSupportActorAllowed').mockImplementation(() => {});
  const end = spyOn(actor, 'endSupportSession').mockImplementation(() => {});
  const set = spyOn(api, 'setApiAuthUser').mockImplementation(() => {});
  const empty = spyOn(client, 'clear');
  let dispose: ReturnType<React.EffectCallback> = undefined;
  const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true,
      value: { getItem: () => null, setItem: () => {}, removeItem: () => {} } });
    renderToStaticMarkup(<QueryClientProvider client={client}><AuthProvider>{null}</AuthProvider></QueryClientProvider>);
    hook.mockRestore();
    expect(effects).toHaveLength(1);
    dispose = effects[0]!();
    await tick();
    const notify = sub.mock.calls[0]![0];
    expect(support).toHaveBeenLastCalledWith(true);
    support.mockClear();
    end.mockClear();
    const refresh = Promise.withResolvers<auth.CloudUserAccessRow>();
    check.mockReturnValueOnce(refresh.promise);
    notify('SIGNED_IN', session('uno'));
    await tick();
    expect(support).not.toHaveBeenCalledWith(false);
    expect(end).not.toHaveBeenCalled();
    refresh.resolve({ platform_role: 'SUPERADMIN' });
    await tick();
    expect(support).toHaveBeenLastCalledWith(true);
    expect(empty).not.toHaveBeenCalled();

    const late = Promise.withResolvers<auth.CloudUserAccessRow>();
    check.mockReturnValueOnce(late.promise);
    notify('TOKEN_REFRESHED', session('uno'));
    await tick();
    check.mockResolvedValueOnce({ platform_role: 'NONE' });
    notify('SIGNED_IN', session('dos'));
    await tick();
    late.resolve({ platform_role: 'SUPERADMIN' });
    await tick();
    expect(support).toHaveBeenLastCalledWith(false);
    expect(set).toHaveBeenLastCalledWith(session('dos').user, '');
    expect(empty).toHaveBeenCalledTimes(1);
    check.mockResolvedValueOnce({ status: 'SUSPENDIDO', platform_role: 'NONE' });
    notify('SIGNED_IN', session('dos'));
    await tick();
    expect(logout).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenLastCalledWith(null);
    expect(empty).toHaveBeenCalledTimes(2);
  } finally {
    if (typeof dispose === 'function') dispose();
    for (const mock of [hook, provider, cache, initial, sub, check, logout, support, end, set, empty]) mock.mockRestore();
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
    client.clear();
  }
});
