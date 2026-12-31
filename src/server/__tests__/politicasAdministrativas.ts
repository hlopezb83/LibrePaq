import { expect, test } from 'bun:test';
import { db } from '../db';
import type { AdminPlatformAlert, WorkspaceQuota } from '../../shared/admin-types';
import { SUFFIX, TEST_USER_ID, TEST_WS_ID, TEST_COMP_FIEL, TEST_SAT_IDS } from './escenarioCuotasYAlertas';
import { SUPER_HEADERS, JSON_HEADERS, reqJson } from './solicitudesAdmin';

export function probarPoliticasAdministrativas() {
  test('5. GET/PUT /admin/workspaces/:workspaceId/quota retorna defaults, persiste cambios y audita', async () => {
    const defRes = await reqJson<WorkspaceQuota>(`/admin/workspaces/${TEST_WS_ID}/quota`, { headers: SUPER_HEADERS });
    expect(defRes.status).toBe(200);
    expect(defRes.body.planTier).toBe('FREE');
    expect(defRes.body.maxCompanies).toBe(3);

    const badPut = await reqJson<{ error: string }>(`/admin/workspaces/${TEST_WS_ID}/quota`, {
      method: 'PUT', headers: JSON_HEADERS,
      body: JSON.stringify({ planTier: 'PRO', maxCompanies: 0, maxCfdisPerMonth: 1000, maxStorageMb: 500 })
    });
    expect(badPut.status).toBe(400);

    const putRes = await reqJson<WorkspaceQuota>(`/admin/workspaces/${TEST_WS_ID}/quota`, {
      method: 'PUT', headers: JSON_HEADERS,
      body: JSON.stringify({ userId: TEST_USER_ID, planTier: 'DESPACHO', maxCompanies: 2, maxCfdisPerMonth: 5000, maxStorageMb: 2048, notes: 'Plan P5' })
    });
    expect(putRes.status).toBe(200);
    expect(putRes.body.planTier).toBe('DESPACHO');
    expect(putRes.body.maxCompanies).toBe(2);
    expect(putRes.body.userId).toBe(TEST_USER_ID);

    const afterGet = await reqJson<WorkspaceQuota>(`/admin/workspaces/${TEST_WS_ID}/quota`, { headers: SUPER_HEADERS });
    expect(afterGet.status).toBe(200);
    expect(afterGet.body.maxCfdisPerMonth).toBe(5000);
  });

  test('6. POST /admin/alerts/scan, GET /admin/alerts y PATCH /admin/alerts/:id/status detectan, deduplican y autoresuelven', async () => {
    const nowIso = new Date().toISOString();
    const insSat = db.prepare(`
      INSERT INTO sat_download_requests (
        id, company_id, id_solicitud_sat, tipo_solicitud, fecha_inicial, fecha_final,
        estado_solicitud, codigo_estado_sat, mensaje_sat, id_paquete_sat, cfdis_descargados,
        modo_ejecucion, soap_request_xml, soap_response_xml, created_at
      ) VALUES (?, ?, ?, 'RECIBIDOS', '2026-11-01', '2026-11-10', ?, ?, 'Test P5', NULL, 0, 'SANDBOX_CRYPTO', '<r/>', '<s/>', ?)
    `);
    insSat.run(TEST_SAT_IDS[0]!, TEST_COMP_FIEL, `S1_${SUFFIX}`, 'ERROR', '5004', nowIso);
    insSat.run(TEST_SAT_IDS[1]!, TEST_COMP_FIEL, `S2_${SUFFIX}`, 'ERROR', '5004', nowIso);
    insSat.run(TEST_SAT_IDS[2]!, TEST_COMP_FIEL, `S3_${SUFFIX}`, 'TERMINADA', '5000', nowIso);

    const scan1 = await reqJson<{ scannedAtIso: string; alertsCreated: number; openAlertsCount: number }>('/admin/alerts/scan', {
      method: 'POST', headers: SUPER_HEADERS
    });
    expect(scan1.status).toBe(200);
    expect(scan1.body.alertsCreated).toBeGreaterThanOrEqual(3);
    expect(scan1.body.openAlertsCount).toBeGreaterThanOrEqual(3);

    const scan2 = await reqJson<{ alertsCreated: number }>('/admin/alerts/scan', { method: 'POST', headers: SUPER_HEADERS });
    expect(scan2.status).toBe(200);
    expect(scan2.body.alertsCreated).toBe(0);

    const openAlerts = await reqJson<AdminPlatformAlert[]>('/admin/alerts?status=open', { headers: SUPER_HEADERS });
    expect(openAlerts.status).toBe(200);
    const fielAlert = openAlerts.body.find(
      (a) => a.code === 'FIEL_EXPIRY_SOON' && a.targetType === 'company' && a.targetId === TEST_COMP_FIEL
    );
    const quotaAlert = openAlerts.body.find(
      (a) => a.code === 'WORKSPACE_QUOTA_REACHED' && a.targetType === 'workspace' && a.targetId === TEST_WS_ID
    );
    const satAlert = openAlerts.body.find(
      (a) => a.code === 'SAT_ERROR_SPIKE_24H' && a.targetType === 'platform' && a.targetId === 'sat_soap'
    );
    expect(fielAlert?.severity).toBe('warning');
    expect(quotaAlert?.severity).toBe('warning');
    expect(satAlert?.severity).toBe('critical');

    const ackRes = await reqJson<AdminPlatformAlert>(`/admin/alerts/${fielAlert!.id}/status`, {
      method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ status: 'acknowledged' })
    });
    expect(ackRes.status).toBe(200);
    expect(ackRes.body.status).toBe('acknowledged');

    const resRes = await reqJson<AdminPlatformAlert>(`/admin/alerts/${fielAlert!.id}/status`, {
      method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ status: 'resolved' })
    });
    expect(resRes.status).toBe(200);
    expect(resRes.body.status).toBe('resolved');
    expect(resRes.body.resolvedBy).toBe('hlopezb@gmail.com');

    // Limpiar condiciones de prueba y verificar autoresolución
    db.prepare('DELETE FROM fiel_credentials WHERE company_id = ?').run(TEST_COMP_FIEL);
    for (const sid of TEST_SAT_IDS) db.prepare('DELETE FROM sat_download_requests WHERE id = ?').run(sid);
    db.prepare('UPDATE workspace_quotas SET max_companies = 10 WHERE workspace_id = ?').run(TEST_WS_ID);

    await reqJson('/admin/alerts/scan', { method: 'POST', headers: SUPER_HEADERS });
    const resolvedList = await reqJson<AdminPlatformAlert[]>('/admin/alerts?status=resolved', { headers: SUPER_HEADERS });
    expect(resolvedList.body.some((a) => a.code === 'WORKSPACE_QUOTA_REACHED' && a.targetId === TEST_WS_ID && a.status === 'resolved')).toBe(true);
    expect(resolvedList.body.some((a) => a.code === 'SAT_ERROR_SPIKE_24H' && a.targetId === 'sat_soap' && a.status === 'resolved')).toBe(true);
  });
}
