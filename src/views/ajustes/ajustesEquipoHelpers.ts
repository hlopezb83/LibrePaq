import type { CompanyAuditLogRecord } from '../../shared/types/despacho-rbac.types';

export function resolveWorkspaceIdForCompany(
  company: { organizationId?: string | null; userId?: string | null } | null | undefined,
  ownWorkspaceId: string
): string {
  if (!company) return ownWorkspaceId;
  return company.organizationId || (company.userId && company.userId !== 'demo' ? `ws_${company.userId.slice(0, 8)}` : ownWorkspaceId);
}

export function filterCompaniesForWorkspace<T extends { organizationId?: string | null; userId?: string | null }>(
  companies: readonly T[],
  workspaceId: string,
  ownWorkspaceId: string
): T[] {
  if (!workspaceId) return [];
  return companies.filter((c) => resolveWorkspaceIdForCompany(c, ownWorkspaceId) === workspaceId);
}

export function maskAuditLogsForReadOnlyClient(
  auditLogs: readonly CompanyAuditLogRecord[],
  ownEmailRaw?: string | null
): CompanyAuditLogRecord[] {
  const ownEmail = (ownEmailRaw || '').trim().toLowerCase();
  return auditLogs.map((log) => {
    const actorLower = (log.actorEmail || '').trim().toLowerCase();
    const maskedEmail = ownEmail && actorLower === ownEmail ? log.actorEmail : 'Despacho Contable';
    const cleanMeta: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(log.metadata || {})) {
      if (k.toLowerCase().includes('email') || (typeof v === 'string' && /[^\s@]+@[^\s@]+\.[^\s@]+/.test(v))) {
        continue;
      }
      cleanMeta[k] = v;
    }
    return { ...log, actorEmail: maskedEmail, metadata: cleanMeta };
  });
}
