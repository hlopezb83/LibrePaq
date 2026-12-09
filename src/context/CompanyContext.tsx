import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { apiClient, invalidateAccountingQueries } from '../lib/api-client';
import { readSearchParam } from '../routerSearchSchemas';
import { useAuth, checkIsSuperAdmin } from './AuthContext';
import { useSupportSession } from '../lib/support-impersonation';
import { loadStoredViewedPeriods, saveStoredViewedPeriods, type ViewedPeriodsMap } from './companyPeriodStorage';
import { buildSupportCompany, readUrlCompanyParam, resolveWorkspaceName } from './companyContextHelpers';
import { useWorkspaceInvitesAndAttribution } from './useWorkspaceInvitesAndAttribution';
import { useCompanyEffectiveRole } from './useCompanyEffectiveRole';
import type { Company } from '../shared/types';
import type { DespachoRole } from '../shared/types/despacho-rbac.types';

export interface UserWorkspace {
  id: string;
  name: string;
  ownerEmail: string;
}

interface CompanyContextValue {
  workspace: UserWorkspace | null;
  renameWorkspace: (nextName: string) => Promise<void>;
  companies: Company[];
  activeCompany: Company | null;
  activeCompanyId: string;
  setActiveCompanyId: (id: string, newCompany?: Company) => void;
  updatePeriod: (year: number, period: number) => void;
  isUpdatingPeriod: boolean;
  isLoading: boolean;
  isRoleResolving: boolean;
  isReadOnlySupportMode: boolean;
  isReadOnlyClient: boolean;
  effectiveCompanyRole: DespachoRole | 'OWNER' | null;
  canManageFiscalConfig: boolean;
}

const CompanyContext = createContext<CompanyContextValue | null>(null);

export function CompanyProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const hasCompanyQueryParam = useRouterState({
    select: (s) =>
      readSearchParam(s.location.search, 'companyId') !== undefined ||
      readSearchParam(s.location.search, 'company') !== undefined
  });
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
  const [activeCompanyId, setActiveCompanyIdState] = useState<string>(
    () => readUrlCompanyParam() || localStorage.getItem(storageKey) || ''
  );

  useEffect(() => {
    setWorkspaceNameOverride(localStorage.getItem(wsStorageKey));
    setViewedPeriods(loadStoredViewedPeriods(userScope));
    const urlComp = readUrlCompanyParam();
    if (urlComp) {
      setActiveCompanyIdState(urlComp);
      localStorage.setItem(storageKey, urlComp);
      return;
    }
    setActiveCompanyIdState(localStorage.getItem(storageKey) || '');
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
      try { localStorage.setItem(wsStorageKey, clean); } catch { /* ignore */ }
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

  const { data: companies = [], isLoading, isError } = useQuery({
    queryKey: ['companies', userScope],
    queryFn: apiClient.getCompanies,
    enabled: Boolean(user) && !authLoading && !hasAdminAccess && !checkIsSuperAdmin(user) && invitesSettled
  });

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
    if (companies.length === 0) {
      if (activeCompanyId !== '') {
        setActiveCompanyIdState('');
        localStorage.removeItem(storageKey);
      }
      return;
    }
    if (!companies.some((c) => c.id === activeCompanyId)) {
      const firstCompany = companies[0];
      if (firstCompany) {
        setActiveCompanyIdState(firstCompany.id);
        localStorage.setItem(storageKey, firstCompany.id);
      }
    }
  }, [companies, activeCompanyId, isLoading, isError, storageKey]);

  const setActiveCompanyId = useCallback(
    (id: string, newCompany?: Company) => {
      if (newCompany) {
        queryClient.setQueryData<Company[]>(['companies', userScope], (prev = []) => [
          ...prev.filter((c) => c.id !== newCompany.id),
          newCompany
        ]);
      }
      setActiveCompanyIdState(id);
      localStorage.setItem(storageKey, id);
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

  const baseActiveCompany = supportCompany ?? companies.find((c) => c.id === activeCompanyId) ?? companies[0] ?? null;
  const resolvedActiveCompanyId = baseActiveCompany?.id ?? '';
  const viewedOverride = resolvedActiveCompanyId ? viewedPeriods[resolvedActiveCompanyId] : undefined;
  const activeCompany = useMemo(
    () =>
      baseActiveCompany && viewedOverride
        ? { ...baseActiveCompany, currentYear: viewedOverride.year, currentPeriod: viewedOverride.period }
        : baseActiveCompany,
    [baseActiveCompany, viewedOverride]
  );

  const {
    isRoleResolving,
    isReadOnlySupportMode,
    isReadOnlyClient,
    effectiveCompanyRole,
    canManageFiscalConfig,
    isExternalCompanyMember,
    clientDespachoName
  } = useCompanyEffectiveRole({
    user,
    baseActiveCompany,
    resolvedActiveCompanyId,
    isSupportImpersonation,
    hasAdminAccess
  });

  const workspace: UserWorkspace | null = useMemo(() => {
    if (!user || isOwner) return null;
    const displayWsName = isExternalCompanyMember ? (clientDespachoName || 'Despacho Contable') : resolvedWsName;
    return {
      id: String(baseActiveCompany?.organizationId || user.user_metadata?.workspace_id || `ws_${user.id.slice(0, 8)}`),
      name: displayWsName,
      ownerEmail: user.email || ''
    };
  }, [user, isOwner, isExternalCompanyMember, clientDespachoName, resolvedWsName, baseActiveCompany?.organizationId]);

  const periodMutation = useMutation({
    mutationFn: ({ companyId, year, period }: { companyId: string; year: number; period: number }) =>
      apiClient.updateCompanyPeriod(companyId, year, period),
    onSuccess: (updatedCompany, vars) => {
      if (updatedCompany) {
        queryClient.setQueryData<Company[]>(['companies', userScope], (prev = []) =>
          prev.map((c) => (c.id === updatedCompany.id ? updatedCompany : c))
        );
      }
      if (vars.companyId) {
        invalidateAccountingQueries(queryClient, vars.companyId);
      }
    }
  });

  const { mutate: mutatePeriod, isPending: isUpdatingPeriod } = periodMutation;
  const updatePeriod = useCallback((year: number, period: number) => {
    if (!resolvedActiveCompanyId) return;
    setViewedPeriods((prev) => {
      const next = { ...prev, [resolvedActiveCompanyId]: { year, period } };
      saveStoredViewedPeriods(userScope, next);
      return next;
    });
    invalidateAccountingQueries(queryClient, resolvedActiveCompanyId);
    if (!isReadOnlySupportMode && !isReadOnlyClient && effectiveCompanyRole !== 'AUXILIAR') {
      mutatePeriod({ companyId: resolvedActiveCompanyId, year, period });
    }
  }, [isReadOnlySupportMode, isReadOnlyClient, effectiveCompanyRole, resolvedActiveCompanyId, userScope, queryClient, mutatePeriod]);

  const contextValue = useMemo<CompanyContextValue>(
    () => ({
      workspace, renameWorkspace, companies: effectiveCompanies, activeCompany, activeCompanyId: resolvedActiveCompanyId,
      setActiveCompanyId, updatePeriod, isUpdatingPeriod, isLoading: isSupportImpersonation ? supportLoading : isLoading,
      isRoleResolving, isReadOnlySupportMode, isReadOnlyClient, effectiveCompanyRole, canManageFiscalConfig
    }),
    [
      workspace, renameWorkspace, effectiveCompanies, activeCompany, resolvedActiveCompanyId,
      setActiveCompanyId, updatePeriod, isUpdatingPeriod, isSupportImpersonation, isRoleResolving,
      isReadOnlySupportMode, isReadOnlyClient, effectiveCompanyRole, canManageFiscalConfig, supportLoading, isLoading
    ]
  );

  return <CompanyContext.Provider value={contextValue}>{children}</CompanyContext.Provider>;
}

export const useOptionalCompany = () => useContext(CompanyContext);

export function useCompany() {
  const ctx = useContext(CompanyContext);
  if (!ctx) throw new Error('useCompany debe usarse dentro de CompanyProvider');
  return ctx;
}
