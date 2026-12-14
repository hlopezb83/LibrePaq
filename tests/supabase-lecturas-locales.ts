import { spyOn } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import { getRequiredSupabase } from '../src/lib/supabase';
import type { Database } from '../src/lib/database.types';

type Simulated = (url: URL, init?: RequestInit) => Response;

export async function withLocalQueries(respond: Simulated, work: () => Promise<void>) {
  const db = getRequiredSupabase();
  const stub = createClient<Database>('http://127.0.0.1:9', 'prueba', {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      return respond(new URL(String(input)), init);
    }, { preconnect: () => {} }) },
  });
  const functions = Object.getOwnPropertyDescriptor(db, 'functions');
  Object.defineProperty(db, 'functions', { value: stub.functions, configurable: true });
  const from = spyOn(db,'from').mockImplementation(stub.from.bind(stub));
  const rpc = spyOn(db,'rpc').mockImplementation(stub.rpc.bind(stub));
  try { await work(); } finally {
    from.mockRestore(); rpc.mockRestore();
    if (functions) Object.defineProperty(db, 'functions', functions);
    else Reflect.deleteProperty(db, 'functions');
  }
}
