import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { User } from '@supabase/supabase-js';
import { setClientReadOnlyMode } from '../lib/support-impersonation';
import { workspaceRbacClient } from '../lib/workspace-rbac-client';
import { resolveClientDespachoName } from '../lib/supabase/supabase-ronda11';
import type { Company } from '../shared/types';
import type { DespachoRole } from '../shared/types/despacho-rbac.types';
import { checkIsSuperAdmin } from './AuthContext';

export function useCompanyEffectiveRole(params: {
  user: User | null;
  baseActiveCompany: Company | null;
  resolvedActiveCompanyId: string;
  isSupportImpersonation: boolean;
  hasAdminAccess: boolean;
}) {
  const { user, baseActiveCompany, resolvedActiveCompanyId, isSupportImpersonation, hasAdminAccess } = params;

  const shouldCheckCompanyRole = Boolean(
    user &&
      resolvedActiveCompanyId &&
      !isSupportImpersonation &&
      !hasAdminAccess &&
      !checkIsSuperAdmin(user) &&
      !user.user_metadata?.is_guest
  );
  const isDirectCompanyOwner = Boolean(
    user && baseActiveCompany?.userId && baseActiveCompany.userId === user.id
  );

  const {
    data: effectiveRoleInfo,
    isLoading: effectiveRoleLoading,
    isError: effectiveRoleError
  } = useQuery({
    queryKey: ['effective-company-role', resolvedActiveCompanyId, user?.id],
    queryFn: () => workspaceRbacClient.getEffectiveCompanyRole(resolvedActiveCompanyId),
    enabled: shouldCheckCompanyRole,
    staleTime: 60_000,
    retry: 2
  });

  const isTransientRoleFallbackOwner = Boolean(effectiveRoleError && isDirectCompanyOwner);
  const isRoleUnresolved = shouldCheckCompanyRole && !effectiveRoleError && (effectiveRoleLoading || !effectiveRoleInfo);
  const isFailClosedNullRole = shouldCheckCompanyRole && !effectiveRoleError && effectiveRoleInfo?.role === null;
  const isReadOnlyClient = isTransientRoleFallbackOwner
    ? false
    : Boolean(
        isRoleUnresolved ||
          (shouldCheckCompanyRole && effectiveRoleError) ||
          isFailClosedNullRole ||
          effectiveRoleInfo?.isReadOnlyClient ||
          effectiveRoleInfo?.role === 'CLIENTE_LECTURA'
      );
  const effectiveCompanyRole: DespachoRole | 'OWNER' | null = isSupportImpersonation
    ? 'CLIENTE_LECTURA'
    : isTransientRoleFallbackOwner
      ? 'OWNER'
      : shouldCheckCompanyRole
        ? isRoleUnresolved || !effectiveRoleInfo?.role
          ? null
          : effectiveRoleInfo.role
        : baseActiveCompany
          ? 'OWNER'
          : null;
  const isReadOnlySupportMode = isSupportImpersonation || isReadOnlyClient;
  const canManageFiscalConfig =
    !isReadOnlyClient && !isReadOnlySupportMode && ['OWNER', 'SOCIO', 'CONTADOR'].includes(effectiveCompanyRole ?? '');
  const isExternalCompanyMember = Boolean(
    isReadOnlyClient ||
      (user && baseActiveCompany?.userId && baseActiveCompany.userId !== 'demo' && baseActiveCompany.userId !== user.id)
  );

  const { data: clientDespachoName } = useQuery({
    queryKey: ['client-despacho-name', resolvedActiveCompanyId, baseActiveCompany?.organizationId],
    queryFn: () =>
      resolveClientDespachoName({ id: resolvedActiveCompanyId, organizationId: baseActiveCompany?.organizationId }),
    enabled: Boolean(resolvedActiveCompanyId && isExternalCompanyMember),
    staleTime: 300_000
  });

  useEffect(() => {
    setClientReadOnlyMode(isReadOnlyClient);
    return () => setClientReadOnlyMode(false);
  }, [isReadOnlyClient]);

  return {
    isRoleResolving: isRoleUnresolved,
    isReadOnlySupportMode,
    isReadOnlyClient,
    effectiveCompanyRole,
    canManageFiscalConfig,
    isExternalCompanyMember,
    clientDespachoName
  };
}
