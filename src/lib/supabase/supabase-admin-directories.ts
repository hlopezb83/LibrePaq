import { supabase } from '../supabase';
import type { AdminAuditLogEntry, AdminAuditLogsPageQuery, AdminCompaniesPageQuery, AdminCompanySummary, AdminPaginatedResponse, AdminUsersPageQuery, AdminUserSummary } from '../../shared/admin-types';
import { normalizePlatformRole } from '../superadmin-env';
import { supabaseAdminApi } from './supabase-admin';
import { supabaseAdminOpsApi } from './supabase-admin-ops';
import { callPaginatedRpc, paginateSlice } from './supabase-edge-helper';

export async function getAdminCompaniesPaginated(
  query?: AdminCompaniesPageQuery & { sortBy?: 'createdAt' | 'polizasCount' | 'cfdisCount'; sortDir?: 'asc' | 'desc' }
): Promise<AdminPaginatedResponse<AdminCompanySummary>> {
  const page = query?.page ?? 1, pageSize = query?.pageSize ?? 20;
  const search = query?.search ?? '', ownerType = query?.ownerType ?? 'ALL', fielFilter = query?.fielFilter ?? 'ALL';
  const sortBy = query?.sortBy ?? 'createdAt', sortDir = query?.sortDir ?? 'desc';
  if (!supabase) return paginateSlice([], page, pageSize);

  const rpc7 = await callPaginatedRpc<AdminCompanySummary>('admin_list_companies_paginated', {
    p_page: page, p_page_size: pageSize, p_search: search, p_owner_type: ownerType, p_fiel_filter: fielFilter,
    p_sort_by: query?.sortBy ?? 'created_at', p_sort_dir: query?.sortDir ?? 'desc'
  });
  if (rpc7) return rpc7;

  if (sortBy === 'createdAt' && sortDir === 'desc') {
    const rpc5 = await callPaginatedRpc<AdminCompanySummary>('admin_list_companies_paginated', {
      p_page: page, p_page_size: pageSize, p_search: search, p_owner_type: ownerType, p_fiel_filter: fielFilter
    });
    if (rpc5) return rpc5;
  }

  const all = await supabaseAdminApi.getAdminCompanies();
  const q = search.trim().toLowerCase();
  const filtered = all.filter((c) => {
    const matchesSearch = !q || c.name.toLowerCase().includes(q) || c.rfc.toLowerCase().includes(q)
      || (c.userEmail || '').toLowerCase().includes(q) || (c.userFullName || '').toLowerCase().includes(q);
    const matchesOwner = ownerType === 'ALL' || c.ownerType === ownerType;
    const matchesFiel = fielFilter === 'ALL'
      || (fielFilter === 'WITH_FIEL' && Boolean(c.hasFiel))
      || (fielFilter === 'WITHOUT_FIEL' && !c.hasFiel);
    return matchesSearch && matchesOwner && matchesFiel;
  });
  const dir = sortDir === 'asc' ? 1 : -1;
  filtered.sort((a, b) => {
    if (sortBy === 'polizasCount') return ((a.polizasCount ?? 0) - (b.polizasCount ?? 0)) * dir;
    if (sortBy === 'cfdisCount') return ((a.cfdisCount ?? 0) - (b.cfdisCount ?? 0)) * dir;
    return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * dir;
  });
  return paginateSlice(filtered, page, pageSize);
}

export async function getAdminUsersPaginated(query?: AdminUsersPageQuery): Promise<AdminPaginatedResponse<AdminUserSummary>> {
  const page = query?.page ?? 1, pageSize = query?.pageSize ?? 20;
  const search = query?.search ?? '', status = query?.status ?? 'ALL', role = query?.role ?? 'ALL';
  if (!supabase) return paginateSlice([], page, pageSize);

  const rpc = await callPaginatedRpc<AdminUserSummary>('admin_list_users_paginated', {
    p_page: page, p_page_size: pageSize, p_search: search, p_status: status, p_role: role
  });
  if (rpc) return rpc;

  const all = await supabaseAdminApi.getAdminUsers();
  const q = search.trim().toLowerCase();
  const filtered = all
    .map((u) => ({ ...u, platformRole: normalizePlatformRole(u.platformRole, u.isSuperAdmin, u.email) }))
    .filter((u) => {
      const matchesSearch = !q || u.email.toLowerCase().includes(q) || u.fullName.toLowerCase().includes(q)
        || (u.workspaceName || '').toLowerCase().includes(q) || (u.workspaceId || '').toLowerCase().includes(q)
        || (u.whatsappPhone || '').toLowerCase().includes(q);
      return matchesSearch && (status === 'ALL' || u.status === status) && (role === 'ALL' || u.platformRole === role);
    });
  return paginateSlice(filtered, page, pageSize);
}

export async function getAdminAuditLogsPaginated(query?: AdminAuditLogsPageQuery): Promise<AdminPaginatedResponse<AdminAuditLogEntry>> {
  const page = query?.page ?? 1, pageSize = query?.pageSize ?? 25;
  const search = query?.search ?? '', action = query?.action ?? '', targetType = query?.targetType ?? '';
  if (!supabase) return paginateSlice([], page, pageSize);

  const rpc = await callPaginatedRpc<AdminAuditLogEntry>('admin_list_audit_logs_paginated', {
    p_page: page, p_page_size: pageSize, p_search: search, p_action: action, p_target_type: targetType
  });
  if (rpc) return rpc;

  const all = await supabaseAdminOpsApi.getAdminAuditLogs(250);
  const q = search.trim().toLowerCase(), actFilter = action.trim().toUpperCase(), tgtFilter = targetType.trim().toLowerCase();
  const filtered = all.filter((entry) => {
    const matchesSearch = !q || entry.actorEmail.toLowerCase().includes(q) || entry.action.toLowerCase().includes(q)
      || entry.targetType.toLowerCase().includes(q) || (entry.targetId || '').toLowerCase().includes(q);
    const matchesAction = !actFilter || actFilter === 'ALL' || entry.action.toUpperCase() === actFilter;
    const matchesTarget = !tgtFilter || tgtFilter === 'all' || entry.targetType.toLowerCase() === tgtFilter;
    return matchesSearch && matchesAction && matchesTarget;
  });
  return paginateSlice(filtered, page, pageSize);
}
