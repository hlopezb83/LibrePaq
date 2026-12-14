import { db } from '../connection';
import type { AdminFielExpirySummary, AdminSatHealthResponse, AdminSatRequestSummary } from '../../shared/admin-types';

export function getAdminSatHealthRepo(): AdminSatHealthResponse {
  const since7dIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const agg = db.query(`
    SELECT COUNT(*) as total,
      SUM(CASE WHEN UPPER(COALESCE(estado_solicitud, '')) IN ('TERMINADA', 'COMPLETADA') THEN 1 ELSE 0 END) as completed,
      SUM(CASE WHEN UPPER(COALESCE(estado_solicitud, '')) IN ('ACEPTADA', 'EN_PROCESO', 'SOLICITADA') THEN 1 ELSE 0 END) as pending,
      SUM(CASE WHEN UPPER(COALESCE(estado_solicitud, '')) NOT IN ('TERMINADA', 'COMPLETADA', 'ACEPTADA', 'EN_PROCESO', 'SOLICITADA') THEN 1 ELSE 0 END) as failed
    FROM sat_download_requests WHERE created_at >= ?
  `).get(since7dIso) as { total: number; completed: number | null; pending: number | null; failed: number | null } | null;

  const breakdown = db.query(`
    SELECT COALESCE(NULLIF(codigo_estado_sat, ''), estado_solicitud) as code, COUNT(*) as count
    FROM sat_download_requests
    WHERE created_at >= ? AND (estado_solicitud = 'ERROR' OR COALESCE(codigo_estado_sat, '') NOT IN ('', '5000', '3'))
    GROUP BY code ORDER BY count DESC
  `).all(since7dIso) as Array<{ code: string; count: number }>;

  const recentRows = db.query(`
    SELECT s.id, s.company_id, c.name as company_name, c.rfc as company_rfc, s.tipo_solicitud,
           s.estado_solicitud, s.codigo_estado_sat, s.mensaje_sat, s.cfdis_descargados, s.created_at
    FROM sat_download_requests s INNER JOIN companies c ON c.id = s.company_id
    ORDER BY s.created_at DESC LIMIT 30
  `).all() as Array<{
    id: string; company_id: string; company_name: string; company_rfc: string; tipo_solicitud: string;
    estado_solicitud: string; codigo_estado_sat: string; mensaje_sat: string; cfdis_descargados: number; created_at: string;
  }>;

  const recentRequests: AdminSatRequestSummary[] = recentRows.map((r) => ({
    id: r.id, companyId: r.company_id, companyName: r.company_name, companyRfc: r.company_rfc,
    tipoSolicitud: r.tipo_solicitud, estadoSolicitud: r.estado_solicitud, codigoEstadoSat: r.codigo_estado_sat,
    mensajeSat: r.mensaje_sat, cfdisDescargados: Number(r.cfdis_descargados), createdAt: r.created_at
  }));

  const fielRows = db.query(`
    SELECT f.company_id, c.name as company_name, c.rfc as company_rfc, f.rfc_titular, f.numero_serie, f.valid_to
    FROM fiel_credentials f INNER JOIN companies c ON c.id = f.company_id ORDER BY f.valid_to ASC
  `).all() as Array<{
    company_id: string; company_name: string; company_rfc: string; rfc_titular: string; numero_serie: string; valid_to: string;
  }>;

  const nowMs = Date.now();
  const expiringFiels: AdminFielExpirySummary[] = fielRows.map((r) => ({
    companyId: r.company_id, companyName: r.company_name, companyRfc: r.company_rfc,
    rfcTitular: r.rfc_titular, numeroSerie: r.numero_serie, validTo: r.valid_to,
    daysRemaining: Math.ceil((new Date(r.valid_to).getTime() - nowMs) / 86_400_000)
  }));

  return {
    totalRequests7d: Number(agg?.total ?? 0),
    completedRequests7d: Number(agg?.completed ?? 0),
    pendingRequests7d: Number(agg?.pending ?? 0),
    failedRequests7d: Number(agg?.failed ?? 0),
    errorCodeBreakdown: breakdown.map((b) => ({ code: b.code, count: Number(b.count) })),
    recentRequests,
    expiringFiels,
    checkedAtIso: new Date().toISOString()
  };
}
