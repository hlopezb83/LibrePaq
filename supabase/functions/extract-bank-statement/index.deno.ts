import assert from 'node:assert/strict';
import { AuthClient } from 'jsr:@supabase/supabase-js@2';

// Invoca el punto de entrada real sin abrir sockets ni necesitar credenciales.
Deno.test('El PDF requiere permiso de escritura y solo se entrega al proveedor tras validar el archivo', async () => {
  const { serve, env: { get } } = Deno;
  const fetch = globalThis.fetch;
  const clients = new Set<InstanceType<typeof AuthClient>>();
  const { startAutoRefresh } = AuthClient.prototype;
  const config = new Map([
    ['SUPABASE_URL', 'http://127.0.0.1:9'], ['SUPABASE_ANON_KEY', 'prueba'],
    ['SUPABASE_SERVICE_ROLE_KEY', 'prueba']
  ]);
  let handle: (req: Request) => Promise<Response>;
  let generation = 'inválido';
  let count = 0;
  let owner = false;
  const input = { companyId: 'empresa', data: 'YWJj', mimeType: 'application/pdf' };
  async function check(status: number, expected: object, body = input, actor = 'prueba') {
    const res = await handle(new Request('http://localhost/extract-bank-statement', {
      method: 'POST', body: JSON.stringify(body), headers: actor ? { authorization: 'Bearer ' + actor } : {}
    }));
    assert.equal(res.status, status);
    assert.deepEqual(await res.json(), expected);
  }
  try {
    // Los clientes son internos al handler. Detener sus intervalos al terminar el ensayo.
    AuthClient.prototype.startAutoRefresh = function () {
      clients.add(this);
      return startAutoRefresh.call(this);
    };
    Reflect.set(Deno, 'serve', (fn: typeof handle) => { handle = fn; });
    Deno.env.get = name => config.get(name);
    globalThis.fetch = async (request, init) => {
      const url = new URL(request instanceof Request ? request.url : String(request));
      if (url.hostname === 'generativelanguage.googleapis.com') {
        count++;
        assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'prueba');
        return Response.json({ candidates: [{ content: { parts: [{ text: generation }] } }] });
      }
      if (url.pathname === '/auth/v1/user') return Response.json({ id: 'actor', email: 'actor@example.test' });
      if (url.pathname === '/rest/v1/user_profiles') return Response.json([{ status: 'ACTIVO', platform_role: 'USER' }]);
      if (url.pathname === '/rest/v1/companies') return Response.json(owner ? [{ id: 'empresa', user_id: 'actor' }] : []);
      throw Error('Solicitud inesperada ' + url.pathname);
    };
    await import('./index.ts');
    await check(401, { ok: false, code: 'UNAUTHORIZED' }, input, '');
    await check(400, { ok: false, code: 'INVALID_INPUT', error: 'companyId requerido' }, { ...input, companyId: ' ' });
    await check(403, { ok: false, code: 'FORBIDDEN', error: 'No tienes autorización sobre esta empresa' });
    owner = true;
    await check(400, { ok: false, code: 'INVALID_INPUT' }, { ...input, data: '' });
    await check(500, { ok: false, code: 'AI_NOT_CONFIGURED' });
    config.set('GEMINI_API_KEY', 'prueba');
    assert.equal(count, 0);
    await check(422, { ok: false, code: 'INVALID_DOCUMENT' });
    generation = '';
    await check(503, { ok: false, code: 'AI_UNAVAILABLE' });
    generation = '{"banco":"Prueba","movimientos":[{"fecha":"05/12/26","abono":125.99}]}';
    await check(200, { ok: true, banco: 'Prueba', moneda: 'MXN', cuenta: '', periodo: '', movimientos: [
      { fecha: '2026-12-05', cargo: 0, abono: 125.99, referencia: 'MOV-BANCO', descripcion: 'Movimiento bancario' }
    ] });
    assert.equal(count, 3);
  } finally {
    Deno.serve = serve;
    Deno.env.get = get;
    globalThis.fetch = fetch;
    AuthClient.prototype.startAutoRefresh = startAutoRefresh;
    for (const client of clients) await client.stopAutoRefresh();
  }
});
