import { expect, spyOn, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '../src/lib/database.types';
import * as backend from '../src/lib/supabase';
import { consultarCruces, conRiesgo } from '../src/lib/aviso-cruces';

test('La revisión en nube distingue permisos, sesión vencida y respuestas incompletas de una póliza sin cruces', async () => {
  const args = { company: 'empresa', journal: 'poliza', actor: 'persona' };
  const data = { company: args.company, journal: args.journal, individual: 0, grouped: 0,
    otherJournals: 0, revision: 'a'.repeat(64) };
  const calls: unknown[] = [];
  let reply = Response.json(data);
  const local = createClient<Database>('http://127.0.0.1:9', 'local', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push([new URL(String(url)).pathname, JSON.parse(String(init?.body))]);
      return reply;
    }, { preconnect: () => {} }) }
  });
  const cloud = spyOn(backend, 'isCloudBackendActive').mockReturnValue(true);
  const client = spyOn(backend, 'getRequiredSupabase').mockReturnValue(local);
  try {
    const ok = await consultarCruces(args);
    expect(ok).toEqual({ status: 'verified', ...data });
    expect(conRiesgo(ok)).toBeFalse();
    expect(calls).toEqual([['/rest/v1/rpc/erp_journal_bank_impact',
      { p_company: args.company, p_journal: args.journal, p_actor: args.actor }]]);
    for (const [status, body, expected] of [
      [403, { code: '42501', message: 'Sin permiso' }, 'denied'],
      [400, { message: 'BANK_SESSION' }, 'stale'],
      [400, { message: 'BANK_JOURNAL' }, 'stale'],
      [400, { message: 'BANK_INCOMPLETE' }, 'unavailable'],
      [200, { ...data, company: 'otra' }, 'stale'],
      [200, { ...data, revision: null }, 'unavailable']
    ] as const) {
      reply = Response.json(body, { status });
      const result = await consultarCruces(args);
      expect(result).toEqual({ status: expected });
      expect(conRiesgo(result)).toBeTrue();
    }
  } finally { client.mockRestore(); cloud.mockRestore(); }
});
