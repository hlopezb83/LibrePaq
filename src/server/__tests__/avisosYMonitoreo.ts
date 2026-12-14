import { expect, test } from 'bun:test';
import { db } from '../db';
import { getAdminCompaniesRepo, getAdminCompanyDetailRepo, getAdminSatHealthRepo } from '../repositories/admin.repo';
import { clearBroadcastRepo, getActiveBroadcastRepo, saveBroadcastRepo } from '../repositories/admin-ops.repo';

export function probarAvisosYMonitoreo(TEMP_SAT_REQ_ID: string) {
  test('5. Broadcasts: publicar, omitir si expiración pasada, y limpiar activos', () => {
    const futureIso = new Date(Date.now() + 3_600_000).toISOString();
    const published = saveBroadcastRepo(
      {
        title: '[TEST] Aviso de Mantenimiento',
        message: 'Ventana programada esta noche',
        type: 'warning',
        expiresAt: futureIso
      },
      'hlopezb@gmail.com',
      'usr_owner_hlopez'
    );

    expect(published.active).toBe(true);
    expect(published.type).toBe('warning');
    expect(getActiveBroadcastRepo()?.id).toBe(published.id);

    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const expired = saveBroadcastRepo(
      {
        title: '[TEST] Aviso Expirado',
        message: 'No debe mostrarse',
        type: 'info',
        expiresAt: pastIso
      },
      'hlopezb@gmail.com',
      'usr_owner_hlopez'
    );
    expect(expired.active).toBe(true);
    expect(getActiveBroadcastRepo()).toBeNull();

    const cleared = clearBroadcastRepo('hlopezb@gmail.com', 'usr_owner_hlopez');
    expect(cleared.cleared).toBe(true);
    expect(getActiveBroadcastRepo()).toBeNull();
  });

  test('6. getAdminSatHealthRepo agrega solicitudes SAT recientes y errores 7d', () => {
    const seedCompany = getAdminCompaniesRepo()[0]!;
    db.prepare(`
      INSERT INTO sat_download_requests (
        id, company_id, id_solicitud_sat, tipo_solicitud, fecha_inicial, fecha_final,
        estado_solicitud, codigo_estado_sat, mensaje_sat, id_paquete_sat, cfdis_descargados,
        modo_ejecucion, soap_request_xml, soap_response_xml, created_at
      ) VALUES (?, ?, ?, 'RECIBIDOS', '2026-11-01', '2026-11-10', 'ERROR', '5004', 'Error de prueba SAT', NULL, 0, 'SANDBOX_CRYPTO', '<req/>', '<res/>', ?)
    `).run(TEMP_SAT_REQ_ID, seedCompany.id, `SOL_${TEMP_SAT_REQ_ID}`, new Date().toISOString());

    const health = getAdminSatHealthRepo();
    expect(health.totalRequests7d).toBeGreaterThanOrEqual(1);
    expect(health.failedRequests7d).toBeGreaterThanOrEqual(1);
    expect(health.errorCodeBreakdown.some((e) => e.code === '5004')).toBe(true);
    expect(health.recentRequests.some((r) => r.id === TEMP_SAT_REQ_ID)).toBe(true);
    expect(Array.isArray(health.expiringFiels)).toBe(true);
  });

  test('7. getAdminCompanyDetailRepo retorna detalle operativo o null si no existe', () => {
    const firstCompany = getAdminCompaniesRepo()[0]!;
    const detail = getAdminCompanyDetailRepo(firstCompany.id);
    expect(detail).not.toBeNull();
    expect(detail?.company.id).toBe(firstCompany.id);
    expect(typeof detail?.accountsCount).toBe('number');
    expect(typeof detail?.polizasCount).toBe('number');
    expect(typeof detail?.cfdisCount).toBe('number');
    expect(typeof detail?.isCurrentPeriodLocked).toBe('boolean');

    expect(getAdminCompanyDetailRepo('comp_inexistente_999')).toBeNull();
  });
}
