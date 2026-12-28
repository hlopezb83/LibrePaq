import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { AlertBanner, LoadingState, getButtonClasses } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { apiClient } from '../../lib/api-client';
import { usePersonal605Mode } from '../../lib/regime-605-mode';
import { isGuestDemoMode } from '../../lib/sandbox/guest-demo-mode';
import { getRequiredSupabase, isCloudBackendActive } from '../../lib/supabase';
import { CfdiInvoicePreviewModal } from './preview/CfdiInvoicePreviewModal';

// Un UUID exacto puede pertenecer a otro ejercicio, o a un REP cuyo mes de pago
// no es el del timbre. Evitar cambiar el periodo activo o recorrer páginas.
export async function buscarComprobante(company: string, uuid: string, signal: AbortSignal) {
  if (!company || !z.guid().safeParse(uuid).success) return null;
  const key = uuid.toUpperCase();
  const exact = (id: string, value: string) => id === company && value.toUpperCase() === key;
  if (!isCloudBackendActive() || isGuestDemoMode()) {
    const docs = (await apiClient.getCfdis(company)).filter(d => exact(d.companyId, d.uuid));
    signal.throwIfAborted();
    return docs.length === 1 ? docs[0] : null;
  }
  const { data, error } = await getRequiredSupabase().from('cfdi_documents')
    .select('id,company_id,uuid').eq('company_id', company).ilike('uuid', key).limit(2).abortSignal(signal);
  signal.throwIfAborted();
  const row = data?.[0];
  if (error || !row?.id || data?.length !== 1 || !exact(row.company_id, row.uuid)) return null;
  const docs = await apiClient.getVaultRows(company, [row.id], true);
  signal.throwIfAborted();
  const doc = docs[0];
  return docs.length === 1 && doc?.id === row.id && exact(doc.companyId, doc.uuid) ? doc : null;
}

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
