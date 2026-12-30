import { expect, test } from 'bun:test';
import { db } from '../src/server/connection';
import { adminRoutes } from '../src/server/routes/admin.routes';

test('El directorio, la cuota, la bitácora y las alertas respetan los permisos de gestión', async () => {
  db.exec('SAVEPOINT admin_despachos');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS user_profiles (
      id TEXT PRIMARY KEY, email TEXT, platform_role TEXT, is_superadmin INTEGER DEFAULT 0, status TEXT
    )`);
    const insert = db.prepare('INSERT INTO user_profiles (id, email, platform_role, status) VALUES (?,?,?,?)');
    insert.run('titular-prueba', 'titular@example.invalid', 'SUPERADMIN', 'ACTIVO');
    insert.run('consulta-prueba', 'consulta@example.invalid', 'SUPPORT_READONLY', 'ACTIVO');
    insert.run('destino-prueba', 'destino@example.invalid', 'NONE', 'ACTIVO');
    const request = async (url: string, method = 'GET', data?: object, actor = 'titular-prueba') => adminRoutes.request('/admin/' + url, {
      method, headers: { 'X-User-Id': actor, 'Content-Type': 'application/json' }, body: data && JSON.stringify(data)
    });
    const quota = 'workspaces/demo-prueba/quota';
    const limits = { planTier: 'PRO', maxCompanies: 9, maxCfdisPerMonth: 5600, maxStorageMb: 750 };
    expect((await request(quota, 'GET', undefined, 'destino-prueba')).status).toBe(403);
    for (const [path, method, data] of [
      [quota, 'PUT', limits], ['users/destino-prueba/role', 'PATCH', { platformRole: 'BILLING_OPS' }],
      ['alerts/scan', 'POST', {}], ['alerts/ausente/status', 'PATCH', { status: 'resolved' }]
    ] as const) {
      expect((await request(path, method, data, 'consulta-prueba')).status).toBe(403);
    }
    expect(await (await request(quota)).json()).toMatchObject({ planTier: 'FREE', maxCompanies: 3 });
    expect((await request(quota, 'PUT', { ...limits, maxCompanies: -1 })).status).toBe(400);
    const saved = await request(quota, 'PUT', limits);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ ...limits, workspaceId: 'demo-prueba' });
    expect(await (await request(quota)).json()).toMatchObject(limits);
    expect(await (await request('users/destino-prueba/role', 'PATCH', { platformRole: 'BILLING_OPS' })).json())
      .toEqual({ userId: 'destino-prueba', platformRole: 'BILLING_OPS' });
    for (const target of ['companies', 'users', 'audit-logs']) {
      const page = await request(target + '/paginated?page=1&pageSize=10');
      expect(page.status).toBe(200);
      expect(await page.json()).toMatchObject({ page: 1, pageSize: 10 });
    }
    expect((await request('alerts?status=incorrecto')).status).toBe(400);
    expect(await (await request('alerts/scan', 'POST')).json()).toMatchObject({ alertsCreated: expect.any(Number) });
    expect(Array.isArray(await (await request('alerts?status=open')).json())).toBe(true);
    expect((await request('alerts/ausente/status', 'PATCH', { status: 'resolved' })).status).toBe(404);
  } finally {
    db.exec('ROLLBACK TO admin_despachos');
    db.exec('RELEASE admin_despachos');
  }
});
