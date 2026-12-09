import { Suspense, useEffect } from 'react';
import { lazyRouteComponent, useNavigate } from '@tanstack/react-router';
import { LoadingState } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';

const LazyDespachoMonitorPanel = lazyRouteComponent(
  () => import('../ajustes/DespachoMonitorPanel'),
  'DespachoMonitorPanel'
);

export function DespachoMonitorRoutePage() {
  const {
    companies,
    activeCompanyId,
    setActiveCompanyId,
    canManageFiscalConfig,
    isLoading,
    isRoleResolving
  } = useCompany();
  const navigate = useNavigate();

  useEffect(() => {
    if (isLoading || isRoleResolving) return;
    if (!canManageFiscalConfig) {
      void navigate({ to: '/', replace: true });
    }
  }, [isLoading, isRoleResolving, canManageFiscalConfig, navigate]);

  if (isLoading || isRoleResolving) {
    return (
      <div className="p-4 max-w-md mx-auto">
        <LoadingState title="Verificando permisos…" bodyClassName="py-5 sm:py-6" />
      </div>
    );
  }

  if (!canManageFiscalConfig) {
    return null;
  }

  return (
    <div className="space-y-4">
      <Suspense fallback={null}>
        <LazyDespachoMonitorPanel
          companies={companies}
          activeCompanyId={activeCompanyId}
          onSelectCompany={(companyId) => setActiveCompanyId(companyId)}
          onOpenEfirma={() => void navigate({ to: '/ajustes', search: { tab: 'efirma' } })}
        />
      </Suspense>
    </div>
  );
}
