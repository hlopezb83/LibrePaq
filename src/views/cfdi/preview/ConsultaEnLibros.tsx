import { Link } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useOptionalCompany } from '../../../context/CompanyContext';
import { linkedPolizaSearch } from '../../../lib/linked-poliza';
import { apiClient } from '../../../lib/api-client';
import type { Poliza } from '../../../shared/types';
import { c1 } from '../../../components/ui/cls';

// La consulta permanece en Bancos. Operar requiere una decisión explícita y un periodo abierto.
export function ConsultaEnLibros({ poliza }: { poliza: Poliza }) {
  const session = useOptionalCompany();
  const { companyId, ejercicio, periodo } = poliza;
  const active = session?.activeCompany;
  const allowed = !!session && !session.isRoleResolving && !session.isLoading && !session.isUpdatingPeriod &&
    !session.isReadOnlySupportMode && session.effectiveCompanyRole !== 'CLIENTE_LECTURA' &&
    !session.isReadOnlyClient && !!session.effectiveCompanyRole && session.activeCompanyId === companyId &&
    active?.id === companyId && active.currentYear === ejercicio && active.currentPeriod === periodo;
  const lock = useQuery({
    queryKey: ['period-lock', companyId, ejercicio, periodo],
    queryFn: () => apiClient.getPeriodLock(companyId, ejercicio, periodo),
    enabled: allowed, retry: false,
  });
  if (!allowed || !lock.isSuccess || lock.isFetching || lock.data?.isLocked !== false) {
    return <span className={c1}>Para operar en Libros se requiere el periodo activo y abierto, con permiso de edición.</span>;
  }
  return <Link to="/polizas" search={linkedPolizaSearch(poliza)} target="_blank" rel="noopener"
    className="rounded-lg border border-blue-300 px-3 py-2 text-sm font-semibold text-blue-800">
    Abrir en Libros para operar ↗ <span className="sr-only">(otra pestaña)</span>
  </Link>;
}
