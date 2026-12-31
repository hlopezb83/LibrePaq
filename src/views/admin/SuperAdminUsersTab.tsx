import { useRef, useState } from 'react';
import type { AdminUserSummary, AdminUsersPageQuery, PlatformRole } from '../../shared/admin-types';
import { useToast } from '../../context/ToastContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { type AdminUserQuotaTarget } from './AdminUserQuotaModal';
import { ADMIN_ROLE_OPTIONS } from './adminFormatters';
import { DirectorioUsuarios } from './DirectorioUsuarios';

interface SuperAdminUsersTabProps {
  users: AdminUserSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  query: AdminUsersPageQuery;
  onQueryChange: (next: AdminUsersPageQuery) => void;
  isLoading: boolean;
  isFetching?: boolean;
  onViewUserCompanies?: (query: string) => void;
  onToggleUserStatus?: (userId: string, nextStatus: 'ACTIVO' | 'SUSPENDIDO') => void;
  onChangeUserRole?: (userId: string, nextRole: PlatformRole) => void;
  mutatingUserId?: string | null;
  canManageQuotas?: boolean;
}

export function useDirectorioUsuarios({
  users,
  total,
  page,
  pageSize,
  totalPages,
  query,
  onQueryChange,
  isLoading,
  isFetching = false,
  onViewUserCompanies,
  onToggleUserStatus,
  onChangeUserRole,
  mutatingUserId = null,
  canManageQuotas = false
}: SuperAdminUsersTabProps) {
  const toast = useToast();
  const { copiedKey: copiedEmail, copy: copyEmail } = useCopyToClipboard<string>(1800);
  const [quotaTarget, setQuotaTarget] = useState<AdminUserQuotaTarget | null>(null);
  const lastQuotaTriggerRef = useRef<HTMLButtonElement | null>(null);
  const statusFilter = query.status || 'ALL';
  const roleFilter = query.role || 'ALL';
  const hasActiveFilters = Boolean(query.search || statusFilter !== 'ALL' || roleFilter !== 'ALL');
  const roleLabel = ADMIN_ROLE_OPTIONS.find((r) => r.value === roleFilter)?.label ?? roleFilter;

  const openQuotaModal = (target: AdminUserQuotaTarget, trigger: HTMLButtonElement) => {
    lastQuotaTriggerRef.current = trigger;
    setQuotaTarget(target);
  };

  const closeQuotaModal = () => {
    setQuotaTarget(null);
    requestAnimationFrame(() => lastQuotaTriggerRef.current?.focus());
  };

  const emptyState = {
    message: 'No se encontraron usuarios con estos criterios.',
    hasActiveFilters,
    onResetFilters: () => onQueryChange({ ...query, page: 1, search: '', status: 'ALL', role: 'ALL' })
  };

  return {
    emptyState, users, total, page, pageSize, totalPages, query, onQueryChange, isLoading, isFetching,
    onViewUserCompanies, onToggleUserStatus, onChangeUserRole, mutatingUserId,
    canManageQuotas, toast, copiedEmail, copyEmail, quotaTarget, statusFilter, roleFilter,
    hasActiveFilters, roleLabel, openQuotaModal, closeQuotaModal
  };
}

export function SuperAdminUsersTab(props: SuperAdminUsersTabProps) {
  const estado = useDirectorioUsuarios(props);
  return <DirectorioUsuarios {...estado} />;
}
