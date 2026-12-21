import React, { createContext, useContext, useMemo, useCallback } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../lib/api-client';
import { saveStoredViewedPeriods } from './companyPeriodStorage';
import { useCompanyEffectiveRole } from './useCompanyEffectiveRole';
import type { Company } from '../shared/types';
import type { DespachoRole } from '../shared/types/despacho-rbac.types';
import { useSeleccionEmpresa } from './useSeleccionEmpresa';
import { useOptionalToast } from './ToastContext';

export interface UserWorkspace {
  id: string;
  name: string;
  ownerEmail: string;
}

interface CompanyContextValue {
  actorId?: string;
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
  const toast = useOptionalToast();
  const {
    queryClient, user, hasAdminAccess, isSupportImpersonation, isOwner, userScope,
    viewedPeriods, setViewedPeriods, activeCompanyId, resolvedWsName, renameWorkspace,
    supportLoading, companies, isLoading, supportCompany, effectiveCompanies,
    setActiveCompanyId, hasCompanyQueryParam
  } = useSeleccionEmpresa();

  const baseActiveCompany = supportCompany ?? companies.find((c) => c.id === activeCompanyId) ??
    (hasCompanyQueryParam ? null : companies[0] ?? null);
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
    },
    onError: () => {
      toast?.warning(
        'Periodo actualizado solo en esta vista',
        'No se pudo guardar el periodo activo en la nube; verifica tu conexión.',
        { id: 'period-sync-error' }
      );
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
      actorId: user?.id,
      workspace, renameWorkspace, companies: effectiveCompanies, activeCompany, activeCompanyId: resolvedActiveCompanyId,
      setActiveCompanyId, updatePeriod, isUpdatingPeriod, isLoading: isSupportImpersonation ? supportLoading : isLoading,
      isRoleResolving, isReadOnlySupportMode, isReadOnlyClient, effectiveCompanyRole, canManageFiscalConfig
    }),
    [
      user?.id, workspace, renameWorkspace, effectiveCompanies, activeCompany, resolvedActiveCompanyId,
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
