import { expect, test } from 'bun:test';
import { db } from '../db';
import { adminRoutes } from '../routes/admin.routes';
import { getAdminCompaniesRepo, getAdminSatHealthRepo } from '../repositories/admin.repo';
import { deleteAdminCompanyRepo, recordAdminAuditLogRepo } from '../repositories/admin-ops.repo';
import { resolveCallerPlatformRoleRepo } from '../repositories/admin-enterprise.helpers';
import { adminApi } from '../../lib/api/admin.api';
import type { AdminAuditLogEntry, AdminCompanySummary, AdminPaginatedResponse, AdminPlatformAlert } from '../../shared/admin-types';
import { SUFFIX, BILLING_ID, REGULAR_ID, WS_ID, COMP_LOW, COMP_HIGH, COMP_DEMO, SAT_IDS } from './escenarioAuditoriaAdmin';
import { SUPER_HEADERS, jsonReq, reqJson } from './solicitudesAdmin';

export function probarMonitoreoAdministrativo() {
  test('6. POST /admin/broadcast rechaza expiresAt en el pasado', async () => {
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const res = await reqJson<{ error: string }>('/admin/broadcast', jsonReq(SUPER_HEADERS, 'POST', {
      title: 'Aviso pasado', message: 'Expirado', type: 'info', expiresAt: pastIso
    }));
    expect(res.status).toBe(400);
  });

  test('7. Ordenamiento global sortBy/sortDir en /admin/companies/paginated y exclusión demo en cuotas', async () => {
    const demoComp = getAdminCompaniesRepo().find((c) => c.id === COMP_DEMO);
    expect(demoComp?.ownerType).toBe('demo');

    const p1 = await reqJson<AdminPaginatedResponse<AdminCompanySummary>>(
      `/admin/companies/paginated?search=${encodeURIComponent(SUFFIX)}&ownerType=user&sortBy=polizasCount&sortDir=desc&page=1&pageSize=1`,
      { headers: SUPER_HEADERS }
    );
    const p2 = await reqJson<AdminPaginatedResponse<AdminCompanySummary>>(
      `/admin/companies/paginated?search=${encodeURIComponent(SUFFIX)}&ownerType=user&sortBy=polizasCount&sortDir=desc&page=2&pageSize=1`,
      { headers: SUPER_HEADERS }
    );
    expect(p1.status).toBe(200);
    expect(p1.body.items[0]?.id).toBe(COMP_HIGH);
    expect(p2.body.items[0]?.id).toBe(COMP_LOW);

    // REGULAR_ID tiene 2 empresas reales (COMP_LOW, COMP_HIGH) + 1 demo (COMP_DEMO).
    // Con maxCompanies = 3, la demo NO debe contar para disparar WORKSPACE_QUOTA_REACHED.
    await reqJson('/admin/alerts/scan', jsonReq(SUPER_HEADERS, 'POST'));
    const alerts = await reqJson<AdminPlatformAlert[]>('/admin/alerts?status=open', { headers: SUPER_HEADERS });
    expect(alerts.body.some((a) => a.code === 'WORKSPACE_QUOTA_REACHED' && a.targetId === WS_ID)).toBe(false);
  });

  test('8. GET /admin/audit-logs/paginated escapa comodines % y _ en search', async () => {
    recordAdminAuditLogRepo({
      actorEmail: `pct_${SUFFIX}@test.mx`,
      action: `WILDCARD_${SUFFIX}`,
      targetType: 'system',
      targetId: `100%_literal_${SUFFIX}`
    });
    recordAdminAuditLogRepo({
      actorEmail: `plain_${SUFFIX}@test.mx`,
      action: `PLAIN_${SUFFIX}`,
      targetType: 'system',
      targetId: `plain_target_${SUFFIX}`
    });

    const pctRes = await reqJson<AdminPaginatedResponse<AdminAuditLogEntry>>(
      `/admin/audit-logs/paginated?search=${encodeURIComponent(`100%_literal_${SUFFIX}`)}`,
      { headers: SUPER_HEADERS }
    );
    expect(pctRes.status).toBe(200);
    expect(pctRes.body.total).toBe(1);
    expect(pctRes.body.items[0]?.action).toBe(`WILDCARD_${SUFFIX}`);

    const onlyPct = await reqJson<AdminPaginatedResponse<AdminAuditLogEntry>>(
      `/admin/audit-logs/paginated?action=${encodeURIComponent(`PLAIN_${SUFFIX}`)}&search=${encodeURIComponent('%')}`,
      { headers: SUPER_HEADERS }
    );
    expect(onlyPct.status).toBe(200);
    expect(onlyPct.body.total).toBe(0);
  });

  test('9. getAdminSatHealthRepo usa buckets mutuamente excluyentes (TERMINADA + 5004 no se duplica)', () => {
    const nowIso = new Date().toISOString();
    const insSat = db.prepare(`
      INSERT INTO sat_download_requests (
        id, company_id, id_solicitud_sat, tipo_solicitud, fecha_inicial, fecha_final,
        estado_solicitud, codigo_estado_sat, mensaje_sat, id_paquete_sat, cfdis_descargados,
        modo_ejecucion, soap_request_xml, soap_response_xml, created_at
      ) VALUES (?, ?, ?, 'RECIBIDOS', '2026-11-01', '2026-11-10', ?, ?, 'Bug18', NULL, 0, 'SANDBOX_CRYPTO', '<r/>', '<s/>', ?)
    `);
    insSat.run(SAT_IDS[0]!, COMP_LOW, `S1_${SUFFIX}`, 'TERMINADA', '5004', nowIso);
    insSat.run(SAT_IDS[1]!, COMP_LOW, `S2_${SUFFIX}`, 'SOLICITADA', '5000', nowIso);
    insSat.run(SAT_IDS[2]!, COMP_LOW, `S3_${SUFFIX}`, 'RECHAZADA', '5002', nowIso);

    const health = getAdminSatHealthRepo();
    expect(health.completedRequests7d + health.pendingRequests7d + health.failedRequests7d).toBe(health.totalRequests7d);
  });

  test('10. BILLING_OPS suspendido es bloqueado por resolveCallerPlatformRoleRepo y middleware Hono', async () => {
    expect((await reqJson(`/admin/users/${BILLING_ID}/status`, jsonReq(SUPER_HEADERS, 'PATCH', { status: 'SUSPENDIDO' }))).status).toBe(200);
    expect(resolveCallerPlatformRoleRepo(BILLING_ID, '')).toBe('NONE');
    expect((await reqJson('/admin/metrics', { headers: { 'X-User-Id': BILLING_ID } })).status).toBe(403);

    expect((await reqJson(`/admin/users/${BILLING_ID}/status`, jsonReq(SUPER_HEADERS, 'PATCH', { status: 'ACTIVO' }))).status).toBe(200);
    expect(resolveCallerPlatformRoleRepo(BILLING_ID, '')).toBe('BILLING_OPS');
    expect((await reqJson('/admin/metrics', { headers: { 'X-User-Id': BILLING_ID } })).status).toBe(200);
  });

  test('11. Paginación fuera de rango (page=99) se ajusta a totalPages (page=1)', async () => {
    const compRes = await reqJson<AdminPaginatedResponse<AdminCompanySummary>>(
      `/admin/companies/paginated?search=${encodeURIComponent(`BugSort Low ${SUFFIX}`)}&page=99&pageSize=20`,
      { headers: SUPER_HEADERS }
    );
    expect(compRes.status).toBe(200);
    expect(compRes.body.totalPages).toBe(1);
    expect(compRes.body.page).toBe(1);
    expect(compRes.body.items.length).toBe(1);

    const logRes = await reqJson<AdminPaginatedResponse<AdminAuditLogEntry>>(
      `/admin/audit-logs/paginated?action=${encodeURIComponent(`WILDCARD_${SUFFIX}`)}&page=99&pageSize=20`,
      { headers: SUPER_HEADERS }
    );
    expect(logRes.status).toBe(200);
    expect(logRes.body.totalPages).toBe(1);
    expect(logRes.body.page).toBe(1);
    expect(logRes.body.items.length).toBe(1);
  });

  test('12. PATCH /admin/users/:id/status retorna 404 para usuario inexistente', async () => {
    const res = await reqJson<{ error: string }>(
      `/admin/users/usr_nonexistent_${SUFFIX}/status`,
      jsonReq(SUPER_HEADERS, 'PATCH', { status: 'SUSPENDIDO' })
    );
    expect(res.status).toBe(404);
  });

  test('13. deleteAdminCompanyRepo autoresuelve alertas abiertas de la empresa eliminada', () => {
    const tmpComp = `comp_al_${SUFFIX}`;
    const tmpAlert = `al_del_${SUFFIX}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO companies (id, name, rfc, regimen_fiscal, codigo_postal, mask_format, current_year, current_period, created_at, user_id)
      VALUES (?, ?, ?, '601', '64000', 'XXX-XX-XXX', 2026, 11, ?, ?)
    `).run(tmpComp, `Alert Del ${SUFFIX}`, `ADL${SUFFIX.slice(0, 3).toUpperCase()}0101DD4`, now, REGULAR_ID);
    db.prepare(`
      INSERT INTO platform_alerts (id, code, severity, category, title, message, target_type, target_id, status, metadata_json, detected_at)
      VALUES (?, 'FIEL_EXPIRED', 'critical', 'fiel_expiry', 'e.firma vencida', 'Msg', 'company', ?, 'open', '{}', ?)
    `).run(tmpAlert, tmpComp, now);

    const del = deleteAdminCompanyRepo(tmpComp, 'hlopezb@gmail.com', 'usr_owner_hlopez');
    expect(del.deleted).toBe(true);
    const row = db.query('SELECT status, resolved_by FROM platform_alerts WHERE id = ?').get(tmpAlert) as {
      status: string; resolved_by: string | null;
    } | null;
    expect(row?.status).toBe('resolved');
    expect(row?.resolved_by).toBe('system_company_deleted');
    db.prepare('DELETE FROM platform_alerts WHERE id = ?').run(tmpAlert);
    db.prepare('DELETE FROM admin_audit_logs WHERE target_id = ?').run(tmpComp);
  });

  test('14. adminApi.getAdminCompaniesPaginated envía sortBy y sortDir en query string', async () => {
    const calledUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calledUrls.push(url);
      return adminRoutes.request(url.replace(/^\/api/, ''), {
        ...init,
        headers: { ...(init?.headers as Record<string, string>), ...SUPER_HEADERS }
      });
    }) as typeof fetch;
    try {
      await adminApi.getAdminCompaniesPaginated({ page: 1, pageSize: 10, sortBy: 'polizasCount', sortDir: 'asc' });
      expect(calledUrls[0]).toContain('sortBy=polizasCount');
      expect(calledUrls[0]).toContain('sortDir=asc');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
}
