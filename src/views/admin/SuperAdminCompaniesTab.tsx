import { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import type { AdminCompaniesPageQuery, AdminCompanySummary, AdminUserSummary, PlatformRole } from '../../shared/admin-types';
import { useToast } from '../../context/ToastContext';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { enrichAndSortCompanies, type CompanySort } from './adminCompaniesHelpers';
import { DirectorioEmpresas } from './DirectorioEmpresas';

interface SuperAdminCompaniesTabProps {
  companies: AdminCompanySummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  query: AdminCompaniesPageQuery;
  onQueryChange: (next: AdminCompaniesPageQuery) => void;
  users?: AdminUserSummary[];
  isLoading: boolean;
  isFetching?: boolean;
  platformRole?: PlatformRole;
  onDeleteCompany?: (companyId: string) => Promise<void> | void;
  isDeletingCompany?: boolean;
}

export function useDirectorioEmpresas({
  companies,
  total,
  page,
  pageSize,
  totalPages,
  query,
  onQueryChange,
  users = [],
  isLoading,
  isFetching = false,
  platformRole = 'NONE',
  onDeleteCompany,
  isDeletingCompany = false
}: SuperAdminCompaniesTabProps) {
  const toast = useToast();
  const { copiedKey: copiedRfc, copy: copyRfc } = useCopyToClipboard<string>(1800);
  const sortBy: CompanySort = query.sortBy ?? 'createdAt';
  const sortDir: 'desc' | 'asc' = query.sortDir ?? 'desc';
  const [inspectingCompanyId, setInspectingCompanyId] = useState<string | null>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  const openDrawer = (companyId: string, trigger: HTMLButtonElement | null) => {
    lastTriggerRef.current = trigger;
    setInspectingCompanyId(companyId);
  };

  const closeDrawer = () => {
    setInspectingCompanyId(null);
    requestAnimationFrame(() => lastTriggerRef.current?.focus());
  };

  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const sortedCompanies = useMemo(
    () => enrichAndSortCompanies(companies, usersById, sortBy, sortDir),
    [companies, usersById, sortBy, sortDir]
  );

  const ownerFilter = query.ownerType || 'ALL';
  const fielFilter = query.fielFilter || 'ALL';
  const hasActiveFilters = Boolean(query.search || ownerFilter !== 'ALL' || fielFilter !== 'ALL');
  const ownerLabel = ownerFilter === 'user' ? 'Usuario' : ownerFilter === 'superadmin' ? 'Superadmin' : 'Demo';
  const fielLabel = fielFilter === 'WITH_FIEL' ? 'e.firma registrada' : 'e.firma sin registrar';
  const inspectingUserId = inspectingCompanyId ? companies.find((c) => c.id === inspectingCompanyId)?.userId : undefined;
  const workspaceHint = inspectingUserId ? usersById.get(inspectingUserId)?.workspaceId : undefined;
  const activitySortAria: 'none' | 'ascending' | 'descending' = sortBy === 'polizasCount' || sortBy === 'cfdisCount' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
  const createdSortAria: 'none' | 'ascending' | 'descending' = sortBy === 'createdAt' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';

  const toggleHeaderSort = (target: 'cfdisCount' | 'createdAt') => {
    const isSame = target === 'cfdisCount' ? sortBy === 'cfdisCount' || sortBy === 'polizasCount' : sortBy === 'createdAt';
    const nextSortBy = isSame ? sortBy : target;
    const nextDir: 'asc' | 'desc' = isSame ? (sortDir === 'desc' ? 'asc' : 'desc') : 'desc';
    onQueryChange({ ...query, page: 1, sortBy: nextSortBy, sortDir: nextDir });
  };

  const renderSortIcon = (ariaState: 'ascending' | 'descending' | 'none') => {
    if (ariaState === 'ascending') return <ArrowUp className="w-3 h-3 text-blue-600 shrink-0" aria-hidden="true" />;
    if (ariaState === 'descending') return <ArrowDown className="w-3 h-3 text-blue-600 shrink-0" aria-hidden="true" />;
    return <ArrowUpDown className="w-3 h-3 text-slate-600 shrink-0" aria-hidden="true" />;
  };

  const emptyState = {
    message: 'No se encontraron empresas con estos filtros.',
    hasActiveFilters,
    onResetFilters: () => onQueryChange({ ...query, page: 1, search: '', ownerType: 'ALL', fielFilter: 'ALL' })
  };

  return {
    emptyState, total, page, pageSize, totalPages, query, onQueryChange, isLoading, isFetching,
    platformRole, onDeleteCompany, isDeletingCompany, toast, copiedRfc, copyRfc, sortBy,
    sortDir, inspectingCompanyId, openDrawer, closeDrawer, sortedCompanies, ownerFilter,
    fielFilter, hasActiveFilters, ownerLabel, fielLabel, workspaceHint, activitySortAria,
    createdSortAria, toggleHeaderSort, renderSortIcon
  };
}

export function SuperAdminCompaniesTab(props: SuperAdminCompaniesTabProps) {
  const estado = useDirectorioEmpresas(props);
  return <DirectorioEmpresas {...estado} />;
}
