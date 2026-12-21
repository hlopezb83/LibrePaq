import { readStorageItem, removeStorageItem, writeStorageItem } from '../lib/storage';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { apiClient } from '../lib/api-client';
import { readSearchParam } from '../routerSearchSchemas';
import { useAuth, checkIsSuperAdmin } from './AuthContext';
import { useSupportSession } from '../lib/support-impersonation';
import { loadStoredViewedPeriods, type ViewedPeriodsMap } from './companyPeriodStorage';
import { buildSupportCompany, readUrlCompanyParam, resolveWorkspaceName } from './companyContextHelpers';
import { useWorkspaceInvitesAndAttribution } from './useWorkspaceInvitesAndAttribution';
import type { Company } from '../shared/types';

export function useSeleccionEmpresa() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const companyParam = useRouterState({
    select: (s) =>
      readSearchParam(s.location.search, 'companyId') ||
      readSearchParam(s.location.search, 'company')
  }) || readUrlCompanyParam();
  const hasCompanyQueryParam = Boolean(companyParam);
  const { user, loading: authLoading, hasAdminAccess, canUseSupportImpersonation } = useAuth();
  const supportSession = useSupportSession();
  const isSupportImpersonation = Boolean(
    supportSession && (canUseSupportImpersonation || checkIsSuperAdmin(user))
  );
  const isOwner = (hasAdminAccess || checkIsSuperAdmin(user)) && !isSupportImpersonation;
  const userScope = user?.id || 'demo';
  const storageKey = `librepaq_company_id_${userScope}`;
  const wsStorageKey = `librepaq_workspace_name_${userScope}`;

  const [workspaceNameOverride, setWorkspaceNameOverride] = useState<string | null>(null);
  const [viewedPeriods, setViewedPeriods] = useState<ViewedPeriodsMap>(() => loadStoredViewedPeriods(userScope));
  const [selectedId, setActiveCompanyIdState] = useState<string>(
    () => readStorageItem(storageKey) || ''
  );

  const activeCompanyId = companyParam || selectedId;

  useEffect(() => {
    setWorkspaceNameOverride(readStorageItem(wsStorageKey));
    setViewedPeriods(loadStoredViewedPeriods(userScope));
    setActiveCompanyIdState(readStorageItem(storageKey) || '');
  }, [storageKey, wsStorageKey, userScope]);

  const defaultWorkspaceName = user
    ? `Despacho Contable — ${user.user_metadata?.full_name || user.email?.split('@')[0] || 'Mi Cartera'}`
    : 'Mi Despacho Contable';
  const resolvedWsName = resolveWorkspaceName(workspaceNameOverride, user?.user_metadata?.workspace_name, defaultWorkspaceName);

  const invitesSettled = useWorkspaceInvitesAndAttribution({
    user,
    isOwner,
    isSupportImpersonation,
    hasAdminAccess,
    defaultWorkspaceName,
    userScope
  });

  const renameWorkspace = useCallback(
    async (nextName: string) => {
      if (isSupportImpersonation) return;
      const clean = nextName.trim();
      if (!clean || !user) return;
      setWorkspaceNameOverride(clean);
      writeStorageItem(wsStorageKey, clean);
      const wsId = String(user.user_metadata?.workspace_id || `ws_${user.id.slice(0, 8)}`);
      await apiClient.updateUserProfileWorkspace({ userId: user.id, workspaceId: wsId, workspaceName: clean });
    },
    [isSupportImpersonation, user, wsStorageKey]
  );

  const { data: supportDetail, isLoading: supportLoading } = useQuery({
    queryKey: ['support-company-detail', supportSession?.companyId],
    queryFn: () => apiClient.getAdminCompanyDetail(supportSession!.companyId),
    enabled: Boolean(isSupportImpersonation && supportSession?.companyId)
  });

  const { data: companies = [], isLoading: companiesLoading, isError } = useQuery({
    queryKey: ['companies', userScope],
    queryFn: apiClient.getCompanies,
    enabled: Boolean(user) && !authLoading && !hasAdminAccess && !checkIsSuperAdmin(user) && invitesSettled
  });

  // Una consulta deshabilitada mientras se aceptan invitaciones aún no ha
  // determinado el acceso. Evita redirigir /despacho o borrar la selección.
  const isLoading = companiesLoading ||
    Boolean(user && !isOwner && !isSupportImpersonation && !invitesSettled);

  const supportCompany: Company | null = useMemo(
    () => buildSupportCompany(isSupportImpersonation, supportSession, supportDetail?.company),
    [isSupportImpersonation, supportSession, supportDetail]
  );

  const effectiveCompanies = useMemo(
    () => (supportCompany ? [supportCompany] : companies),
    [supportCompany, companies]
  );

  useEffect(() => {
    if (isLoading || isError) return;
    // Un enlace ajeno no debe sobrescribir la última empresa autorizada.
    if (hasCompanyQueryParam) {
      if (companies.some((company) => company.id === activeCompanyId)) {
        setActiveCompanyIdState(activeCompanyId);
        writeStorageItem(storageKey, activeCompanyId);
      }
      return;
    }
    if (companies.length === 0) {
      if (activeCompanyId !== '') {
        setActiveCompanyIdState('');
        removeStorageItem(storageKey);
      }
      return;
    }
    if (!companies.some((c) => c.id === activeCompanyId)) {
      const firstCompany = companies[0];
      if (firstCompany) {
        setActiveCompanyIdState(firstCompany.id);
        writeStorageItem(storageKey, firstCompany.id);
      }
    }
  }, [companies, activeCompanyId, isLoading, isError, storageKey, hasCompanyQueryParam]);

  const setActiveCompanyId = useCallback(
    (id: string, newCompany?: Company) => {
      if (newCompany) {
        queryClient.setQueryData<Company[]>(['companies', userScope], (prev = []) => [
          ...prev.filter((c) => c.id !== newCompany.id),
          newCompany
        ]);
      }
      setActiveCompanyIdState(id);
      writeStorageItem(storageKey, id);
      if (hasCompanyQueryParam) {
        void navigate({
          to: '.',
          search: (prev) => ({ ...prev, companyId: id }),
          replace: true
        });
      }
    },
    [queryClient, userScope, storageKey, hasCompanyQueryParam, navigate]
  );

  return {
    queryClient, user, hasAdminAccess, isSupportImpersonation, isOwner, userScope,
    viewedPeriods, setViewedPeriods, activeCompanyId, resolvedWsName, renameWorkspace,
    supportLoading, companies, isLoading: authLoading || isLoading, supportCompany, effectiveCompanies,
    setActiveCompanyId, hasCompanyQueryParam
  };
}
