import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { AlertBanner, LoadingState, getButtonClasses } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { buscarComprobante } from '../../lib/consulta-comprobante';
import { usePersonal605Mode } from '../../lib/regime-605-mode';
import { CfdiInvoicePreviewModal } from './preview/CfdiInvoicePreviewModal';

export function ConsultaComprobante({ company, uuid }: { company?: string; uuid: string }) {
  const navigate = useNavigate();
  const { activeCompany, actorId, effectiveCompanyRole, isReadOnlySupportMode, isLoading, isRoleResolving } = useCompany();
  const { isPersonal605Active } = usePersonal605Mode(activeCompany);
  const ready = !isLoading && !isRoleResolving && !isPersonal605Active && !!company && company === activeCompany?.id &&
    !!actorId && !!effectiveCompanyRole;
  const query = useQuery({
    queryKey: ['cfdis', company, 'uuid', uuid, actorId, effectiveCompanyRole, isReadOnlySupportMode],
    queryFn: ({ signal }) => buscarComprobante(company ?? '', uuid, signal),
    enabled: ready, retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  if (isLoading || isRoleResolving || (ready && query.isFetching)) return <LoadingState title="Consultando la Bóveda…" />;
  const search = { companyId: activeCompany?.id };
  return <div className="space-y-3">
    {ready && query.isSuccess && query.data
      ? <CfdiInvoicePreviewModal cfdi={query.data} isReadOnlyClient
          onClose={() => void navigate({ to: '/add', search, replace: true })} />
      : <AlertBanner tone="warning" liveMode="alert">No se pudo confirmar un único CFDI. Revisa la empresa, el UUID y tus permisos.</AlertBanner>}
    <Link to="/add" search={search} className={getButtonClasses('secondary', 'sm')}>Volver a la Bóveda</Link>
  </div>;
}
