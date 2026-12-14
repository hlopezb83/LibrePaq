import { db } from '../connection';
import type { PlatformAlertCategory, PlatformAlertSeverity } from '../../shared/admin-types';
import { tableColumns } from './admin-company-schema';

export interface AlertCandidate {
  code: string;
  severity: PlatformAlertSeverity;
  category: PlatformAlertCategory;
  title: string;
  message: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
}

export const alertDedupKey = (code: string, targetType: string, targetId: string | null): string =>
  `${code}::${targetType}::${targetId ?? ''}`;

/**
 * Recolecta candidatos de alertas automáticas (FIEL, errores SAT 24h y cuotas de workspace).
 */
export function collectHealthCandidates(nowMs: number): AlertCandidate[] {
  const candidates: AlertCandidate[] = [];
  const fielRows = db
    .query('SELECT f.company_id, c.name as company_name, c.rfc as company_rfc, f.valid_to FROM fiel_credentials f INNER JOIN companies c ON c.id = f.company_id')
    .all() as Array<{ company_id: string; company_name: string; company_rfc: string; valid_to: string }>;
  for (const r of fielRows) {
    const days = Math.ceil((new Date(r.valid_to).getTime() - nowMs) / 86_400_000);
    if (Number.isFinite(days) && days <= 30) {
      candidates.push({
        code: days <= 0 ? 'FIEL_EXPIRED' : 'FIEL_EXPIRY_SOON',
        severity: days <= 0 ? 'critical' : 'warning',
        category: 'fiel_expiry',
        title: days < 0 ? 'e.firma vencida' : 'e.firma próxima a vencer',
        message:
          days <= 0
            ? `La e.firma de ${r.company_name} (${r.company_rfc}) venció hace ${Math.abs(days)} días.`
            : `La e.firma de ${r.company_name} (${r.company_rfc}) vence en ${days} días.`,
        targetType: 'company',
        targetId: r.company_id,
        metadata: { companyId: r.company_id, companyName: r.company_name, rfc: r.company_rfc, validTo: r.valid_to, daysRemaining: days }
      });
    }
  }

  const since24hIso = new Date(nowMs - 24 * 3_600_000).toISOString();
  const satAgg = db
    .query("SELECT COUNT(*) as total, SUM(CASE WHEN estado_solicitud = 'ERROR' OR COALESCE(codigo_estado_sat, '') NOT IN ('', '5000', '3') THEN 1 ELSE 0 END) as failed FROM sat_download_requests WHERE created_at >= ?")
    .get(since24hIso) as { total: number; failed: number | null } | null;
  const satTotal = Number(satAgg?.total ?? 0);
  const satFailed = Number(satAgg?.failed ?? 0);
  if (satTotal >= 3 && satFailed / satTotal > 0.2) {
    const pct = Math.round((satFailed / satTotal) * 100);
    candidates.push({
      code: 'SAT_ERROR_SPIKE_24H',
      severity: 'critical',
      category: 'sat_error_spike',
      title: 'Pico de errores en descargas SAT (24h)',
      message: `${satFailed} de ${satTotal} solicitudes SAT en las últimas 24h fallaron (${pct}%).`,
      targetType: 'platform',
      targetId: 'sat_soap',
      metadata: { total24h: satTotal, failed24h: satFailed, errorRatePct: pct }
    });
  }

  const hasProfileWs = tableColumns('user_profiles').has('workspace_id');
  const wsFilter = hasProfileWs
    ? '((wq.user_id IS NOT NULL AND c.user_id = wq.user_id) OR c.user_id IN (SELECT up.id FROM user_profiles up WHERE up.workspace_id = wq.workspace_id))'
    : "(wq.user_id IS NOT NULL AND wq.user_id != '' AND c.user_id = wq.user_id)";
  const quotaRows = db
    .query(
      `SELECT wq.workspace_id, wq.user_id, wq.plan_tier, wq.max_companies,
        (SELECT COUNT(*) FROM companies c WHERE upper(c.rfc) != 'CEJ2106158A0' AND upper(c.name) NOT LIKE '[DEMO]%' AND ${wsFilter}) as companies_count
       FROM workspace_quotas wq WHERE wq.max_companies > 0`
    )
    .all() as Array<{ workspace_id: string; user_id: string | null; plan_tier: string; max_companies: number; companies_count: number }>;
  for (const q of quotaRows) {
    const count = Number(q.companies_count);
    const max = Number(q.max_companies);
    if (count >= max) {
      candidates.push({
        code: 'WORKSPACE_QUOTA_REACHED',
        severity: count > max ? 'critical' : 'warning',
        category: 'quota_limit',
        title: `Límite de empresas alcanzado en workspace ${q.workspace_id}`,
        message: `El workspace ${q.workspace_id} (${q.plan_tier}) alcanzó ${count}/${max} empresas permitidas.`,
        targetType: 'workspace',
        targetId: q.workspace_id,
        metadata: { workspaceId: q.workspace_id, userId: q.user_id, planTier: q.plan_tier, companiesCount: count, maxCompanies: max }
      });
    }
  }
  return candidates;
}
