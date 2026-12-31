import assert from 'node:assert/strict';
import { AuthClient } from 'jsr:@supabase/supabase-js@2';

type Entry = (req: Request) => Promise<Response>;

// Invoca Deno.serve sin sockets ni credenciales y detiene los temporizadores de los clientes creados por el handler.
function edgeTest(
  title: string,
  load: () => Promise<unknown>,
  run: (handle: Entry, config: Map<string, string>) => Promise<void>
) {
  Deno.test(title, async () => {
    const { serve, env: { get } } = Deno;
    const fetch = globalThis.fetch;
    const clients = new Set<InstanceType<typeof AuthClient>>();
    const { startAutoRefresh } = AuthClient.prototype;
    const config = new Map<string, string>();
    let handle!: Entry;
    try {
      AuthClient.prototype.startAutoRefresh = function () {
        clients.add(this);
        return startAutoRefresh.call(this);
      };
      Reflect.set(Deno, 'serve', (fn: Entry) => { handle = fn; });
      Deno.env.get = name => config.get(name);
      await load();
      await run(handle, config);
    } finally {
      Deno.serve = serve;
      Deno.env.get = get;
      globalThis.fetch = fetch;
      AuthClient.prototype.startAutoRefresh = startAutoRefresh;
      for (const client of clients) await client.stopAutoRefresh();
    }
  });
}

for (const [name, load] of [
  ['sat-soap-sync', () => import('../sat-soap-sync/index.ts')],
  ['sat-status-verify', () => import('../sat-status-verify/index.ts')],
  ['admin-ops', () => import('../admin-ops/index.ts')],
  ['workspace-invites', () => import('../workspace-invites/index.ts')],
  ['onboarding-followup', () => import('../onboarding-followup/index.ts')],
  ['admin-health-monitor', () => import('../admin-health-monitor/index.ts')]
] as const) {
  edgeTest(name + ' conserva CORS, método, configuración y acceso', load, async (handle, config) => {
    const request = (method: string, origin: string) =>
      handle(new Request('http://localhost/' + name, { method, headers: { Origin: origin } }));
    const origin = 'http://localhost:5173';
    const preflight = await request('OPTIONS', origin);
    assert.equal(preflight.status, 200);
    assert.equal(await preflight.text(), 'ok');
    assert.equal(preflight.headers.get('vary'), 'Origin');
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST, OPTIONS');
    assert.equal(preflight.headers.get('access-control-allow-headers'),
      'authorization, x-client-info, apikey, content-type' + (name === 'admin-health-monitor' ? ', x-cron-secret' : ''));
    const method = await request('GET', 'https://example.test');
    assert.equal(method.status, 405);
    assert.equal(method.headers.get('access-control-allow-origin'), 'https://librepaq.com');
    assert.deepEqual(await method.json(), { ok: false, error: 'Método no permitido' });
    const result = await request('POST', origin);
    assert.equal(result.status, 500);
    assert.equal(result.headers.get('Content-Type'), 'application/json');
    const error = name === 'workspace-invites' ? 'Configuración incompleta'
      : name === 'onboarding-followup' ? 'Configuración incompleta de servidor'
      : 'Configuración de servidor incompleta en Edge Function';
    assert.deepEqual(await result.json(), { ok: false, error });
    config.set('SUPABASE_URL', 'http://127.0.0.1:9');
    config.set('SUPABASE_SERVICE_ROLE_KEY', 'prueba');
    const missing = await request('POST', origin);
    assert.equal(missing.status, 401);
    const message = name === 'admin-health-monitor' ? 'Autorización requerida (Bearer JWT o x-cron-secret)'
      : name === 'workspace-invites' ? 'Authorization Bearer requerido' : 'Header Authorization Bearer requerido';
    assert.deepEqual(await missing.json(), { ok: false, error: message });
  });
}

for (const bank of [true, false]) {
  const name = bank ? 'extract-bank-statement' : 'extract-csf';
  const title = bank ? 'El PDF requiere permiso de escritura y solo se entrega al proveedor tras validar el archivo'
    : 'La CSF valida membresías y distingue constancia inválida, reintento y proveedor no disponible';
  const load = bank ? () => import('../extract-bank-statement/index.ts') : () => import('../extract-csf/index.ts');
  edgeTest(title, load, async (handle, config) => {
    config.set('SUPABASE_URL', 'http://127.0.0.1:9');
    config.set('SUPABASE_ANON_KEY', 'prueba');
    config.set('SUPABASE_SERVICE_ROLE_KEY', 'prueba');
    let generation = 'inválido';
    let count = 0;
    let owner = false;
    let role = 'USER';
    let readOnly = false;
    let active = true;
    const input = { companyId: 'empresa', data: 'YWJj', mimeType: 'application/pdf' };
    async function check(status: number, expected: object, body: unknown = input, actor = 'prueba', method = 'POST') {
      const res = await handle(new Request('http://localhost/' + name, {
        method, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
        headers: actor ? { authorization: 'Bearer ' + actor } : {}
      }));
      assert.equal(res.status, status);
      assert.equal(res.headers.get('Content-Type'), 'application/json');
      assert.deepEqual(await res.json(), expected);
    }
    globalThis.fetch = async (request, init) => {
      const url = new URL(request instanceof Request ? request.url : String(request));
      if (url.hostname === 'generativelanguage.googleapis.com') {
        count++;
        assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'prueba');
        return Response.json({ candidates: [{ content: { parts: [{ text: generation }] } }] });
      }
      if (url.pathname === '/auth/v1/user') return Response.json({ id: 'actor', email: 'actor@example.test' });
      if (url.pathname === '/rest/v1/user_profiles') return Response.json([{ status: active ? 'ACTIVO' : 'SUSPENDIDO', platform_role: role }]);
      if (url.pathname === '/rest/v1/workspace_members') return Response.json(readOnly ? [{ role: 'CLIENTE_LECTURA' }] : []);
      if (url.pathname === '/rest/v1/companies') return Response.json(owner ? [{ id: 'empresa', user_id: 'actor' }] : []);
      throw Error('Solicitud inesperada ' + url.pathname);
    };
    const preflight = await handle(new Request('http://localhost/' + name, { method: 'OPTIONS' }));
    assert.equal(preflight.status, 200);
    assert.equal(await preflight.text(), 'ok');
    await check(400, { ok: false, code: 'INVALID_INPUT' }, input, '', 'GET');
    await check(401, { ok: false, code: 'UNAUTHORIZED' }, input, '');
    config.delete('SUPABASE_ANON_KEY');
    await check(401, { ok: false, code: 'UNAUTHORIZED' });
    config.set('SUPABASE_ANON_KEY', 'prueba');
    config.delete('SUPABASE_SERVICE_ROLE_KEY');
    await check(403, { ok: false, code: 'FORBIDDEN', error: 'Configuración incompleta' });
    config.set('SUPABASE_SERVICE_ROLE_KEY', 'prueba');
    active = false;
    await check(403, { ok: false, code: 'FORBIDDEN', error: 'Se requiere un perfil activo' });
    active = true;
    role = 'SUPPORT_READONLY';
    await check(403, { ok: false, code: 'FORBIDDEN', error: 'Acceso denegado: soporte de solo lectura no tiene permisos de operación' });
    role = 'USER';
    if (bank) {
      await check(400, { ok: false, code: 'INVALID_INPUT', error: 'companyId requerido' }, { ...input, companyId: ' ' });
      await check(403, { ok: false, code: 'FORBIDDEN', error: 'No tienes autorización sobre esta empresa' });
      owner = true;
    } else {
      readOnly = true;
      await check(403, { ok: false, code: 'FORBIDDEN', error: 'Acceso denegado: tu rol es de solo lectura' });
      readOnly = false;
    }
    await check(400, { ok: false, code: 'INVALID_INPUT' }, '{');
    await check(400, { ok: false, code: 'INVALID_INPUT' }, { ...input, data: '' });
    await check(413, { ok: false, code: 'FILE_TOO_LARGE' }, { ...input, data: 'A'.repeat(12 * 1024 * 1024) });
    await check(500, { ok: false, code: 'AI_NOT_CONFIGURED' });
    config.set('GEMINI_API_KEY', 'prueba');
    assert.equal(count, 0);
    await check(422, { ok: false, code: bank ? 'INVALID_DOCUMENT' : 'NOT_A_CSF' });
    generation = '';
    await check(503, { ok: false, code: 'AI_UNAVAILABLE' });
    if (bank) {
      generation = '{"banco":"Prueba","movimientos":[{"fecha":"05/12/26","abono":125.99}]}';
      await check(200, { ok: true, banco: 'Prueba', moneda: 'MXN', cuenta: '', periodo: '', movimientos: [
        { fecha: '2026-12-05', cargo: 0, abono: 125.99, referencia: 'MOV-BANCO', descripcion: 'Movimiento bancario' }
      ] });
      assert.equal(count, 3);
    } else {
      generation = '{"rfc":"aaa010101aaa","name":" Ejemplo " }';
      await check(200, { ok: true, data: { rfc: 'AAA010101AAA', name: 'Ejemplo', codigoPostal: '', regimenFiscal: '', curp: null } });
      assert.equal(count, 4);
    }
  });
}
