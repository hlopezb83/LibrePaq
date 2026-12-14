import type { AdminCompanySummary, AdminPaginatedResponse, AdminPlatformAlert, PlatformAlertCategory, PlatformAlertSeverity, PlatformAlertStatus, WorkspacePlanTier, WorkspaceQuota } from '../../shared/admin-types';
export { tableExists, tableColumns, resolveCallerPlatformRoleRepo } from './admin-company-schema';
export { type AlertCandidate, alertDedupKey, collectHealthCandidates } from './admin-health-alerts';

export type AdminCompanySortBy = 'createdAt' | 'polizasCount' | 'cfdisCount';

export type AdminCompanySortDir = 'asc' | 'desc';

export interface QuotaDbRow {
  workspace_id: string;
  user_id: string | null;
  plan_tier: string;
  max_companies: number;
  max_cfdis_per_month: number;
  max_storage_mb: number;
  notes: string | null;
  updated_at: string;
  updated_by: string | null;
}

export interface AlertDbRow {
  id: string;
  code: string;
  severity: string;
  category: string;
  title: string;
  message: string;
  target_type: string;
  target_id: string | null;
  status: string;
  metadata_json: string;
  detected_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
}

const VALID_PLAN_TIERS: ReadonlySet<WorkspacePlanTier> = new Set(['FREE', 'PRO', 'DESPACHO', 'ENTERPRISE']);

export function parseMetadataJson(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function paginateItems<T>(items: T[], page?: number, pageSize?: number): AdminPaginatedResponse<T> {
  const safePageSize = Math.max(1, Math.min(100, Math.floor(Number(pageSize) || 20)));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / safePageSize));
  const safePage = Math.min(Math.max(1, Math.floor(Number(page) || 1)), totalPages);
  const start = (safePage - 1) * safePageSize;
  return {
    items: items.slice(start, start + safePageSize),
    total,
    page: safePage,
    pageSize: safePageSize,
    totalPages
  };
}

/**
 * Escapa comodines LIKE (\, %, _) para consultas SQLite con ESCAPE '\'.
 */
export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Ordena empresas globalmente antes de aplicar paginación.
 */
export function sortAdminCompanies<T extends AdminCompanySummary>(
  items: T[],
  sortBy: AdminCompanySortBy = 'createdAt',
  sortDir: AdminCompanySortDir = 'desc'
): T[] {
  const dir = sortDir === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    if (sortBy === 'polizasCount') {
      const diff = (a.polizasCount ?? 0) - (b.polizasCount ?? 0);
      if (diff !== 0) return diff * dir;
    } else if (sortBy === 'cfdisCount') {
      const diff = (a.cfdisCount ?? 0) - (b.cfdisCount ?? 0);
      if (diff !== 0) return diff * dir;
    } else {
      const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      if (diff !== 0) return diff * dir;
    }
    return a.id.localeCompare(b.id) * dir;
  });
}

export function mapQuotaRow(row: QuotaDbRow): WorkspaceQuota {
  const planTier = VALID_PLAN_TIERS.has(row.plan_tier as WorkspacePlanTier) ? (row.plan_tier as WorkspacePlanTier) : 'FREE';
  return {
    workspaceId: row.workspace_id,
    userId: row.user_id ?? null,
    planTier,
    maxCompanies: Number(row.max_companies),
    maxCfdisPerMonth: Number(row.max_cfdis_per_month),
    maxStorageMb: Number(row.max_storage_mb),
    notes: row.notes ?? null,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by ?? null
  };
}

export function mapAlertRow(row: AlertDbRow): AdminPlatformAlert {
  const severity: PlatformAlertSeverity = row.severity === 'critical' || row.severity === 'warning' ? row.severity : 'info';
  const category: PlatformAlertCategory =
    row.category === 'fiel_expiry' || row.category === 'sat_error_spike' || row.category === 'quota_limit' ? row.category : 'system';
  const status: PlatformAlertStatus = row.status === 'acknowledged' || row.status === 'resolved' ? row.status : 'open';
  return {
    id: row.id,
    code: row.code,
    severity,
    category,
    title: row.title,
    message: row.message,
    targetType: row.target_type,
    targetId: row.target_id,
    status,
    metadata: parseMetadataJson(row.metadata_json),
    detectedAt: row.detected_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by
  };
}
