import { useCompany } from '../../context/CompanyContext';
import { useAuth } from '../../context/AuthContext';
import { showBridge } from '../../lib/librecarga/configuracion';

export function useMcpAccess() {
  const { activeCompany, actorId, effectiveCompanyRole, isRoleResolving, isLoading, isReadOnlySupportMode, isReadOnlyClient } = useCompany();
  const { hasAdminAccess, loading } = useAuth();
  const waiting = isLoading || loading || isRoleResolving;
  const allowed = !!actorId && !!activeCompany && !hasAdminAccess && showBridge(activeCompany, effectiveCompanyRole,
    isReadOnlyClient || isReadOnlySupportMode);
  const identity = allowed && activeCompany && actorId
    ? { context: { company: activeCompany.id, actor: actorId }, name: activeCompany.name, rfc: activeCompany.rfc }
    : null;
  return { waiting, identity };
}

