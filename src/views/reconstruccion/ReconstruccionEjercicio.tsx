import { useOptionalAuth } from '../../context/AuthContext';
import { useOptionalCompany } from '../../context/CompanyContext';
import { isGuestDemoMode } from '../../lib/sandbox/guest-demo-mode';
import { isSandboxDemoCompany } from '../../lib/sandbox-demo-constants';
import { PanelEjercicio } from './PanelEjercicio';
export { ContenidoEjercicio } from './ContenidoEjercicio';

type Scope = { companyId: string; year: number; period: number };

export function ReconstruccionEjercicio(scope: Scope) {
  const s = useOptionalCompany();
  const auth = useOptionalAuth();
  const company = s?.activeCompany;
  if (!auth?.user || auth.loading || auth.isSuspended || auth.hasAdminAccess || auth.isGuest || isGuestDemoMode() ||
    (auth.session && auth.session.user.id !== auth.user.id) ||
    !s || s.actorId !== auth.user.id || s.isRoleResolving || s.isLoading || s.isUpdatingPeriod ||
    s.isReadOnlyClient || s.isReadOnlySupportMode || !['AUXILIAR','CONTADOR','SOCIO','OWNER'].includes(s.effectiveCompanyRole ?? '') ||
    !company || isSandboxDemoCompany(company) || s.activeCompanyId !== scope.companyId || company.id !== scope.companyId ||
    company.currentYear !== scope.year || !Number.isInteger(scope.year) || company.currentPeriod !== scope.period ||
    !Number.isInteger(scope.period) || scope.period < 1 || scope.period > 13) return null;
  return <PanelEjercicio key={[s.actorId,s.effectiveCompanyRole,auth.platformRole].join('/')} {...scope} rfc={company.rfc} />;
}
