import { useQuery } from '@tanstack/react-query';
import { AlertBanner, LoadingState } from '../../components/ui';
import { apiClient } from '../../lib/api-client';
import type { BankTarget } from '../../lib/consulta-bancaria';
import { bankEligible } from '../../shared/bank-registry';
import { parseCalendarDate } from '../../shared/date-utils';
import { BankStatementTable } from './BankStatementTable';

// Soporte tiene la misma lectura del auxiliar que en Bancos. El acuse, su versión
// y el PDF pertenecen al despacho y no se consultan ni se dan por verificados.
export function MovimientoSoporte({ target, actor }: { target: BankTarget; actor?: string }) {
  const { company, account, year, month, cruce, originBank } = target;
  const lineId = target.line ?? cruce?.line;
  const query = useQuery({
    queryKey: ['bank-reconciliation', company, 'support-line', actor, target],
    enabled: !!actor && !!lineId,
    retry: false, gcTime: 0,
    queryFn: async ({ signal }) => {
      const data = await apiClient.getBankReconciliation(company, account, year, month);
      signal.throwIfAborted();
      const lines = data.statementLines.filter(row => row.id === lineId);
      const line = lines[0];
      if (!line || lines.length !== 1 || data.account.companyId !== company || data.account.id !== account ||
          data.ejercicio !== year || data.periodo !== month || line.companyId !== company || line.accountId !== account ||
          line.ejercicio !== year || line.periodo !== month || (line.currency && line.currency !== data.account.currency) ||
          (cruce && line.matchedMovementId !== cruce.movement) ||
          (originBank && data.account.bankSourceId !== originBank)) return null;
      const day = line.fecha.slice(0, 10);
      const date = parseCalendarDate(day);
      if (date.isoDate !== day || date.year !== year || date.month !== month || !bankEligible(data.account, day)) return null;
      return { ...data, statementLines: lines, bookMovements: [] };
    },
  });
  return <>
    <AlertBanner title="Modo Soporte.">
      {lineId && actor && 'Solo se muestra el movimiento del auxiliar de LibrePaq. '}
      Para verificar la versión del acuse y el PDF, abre este enlace con una cuenta autorizada del despacho.
    </AlertBanner>
    {lineId && actor && (query.isPending || query.isFetching ?
      <LoadingState title="Consultando el movimiento del auxiliar…" /> :
      query.isError || !query.data ?
        <AlertBanner tone="warning" liveMode="alert">No se pudo confirmar el movimiento. Revisa el auxiliar en Bancos.</AlertBanner> :
        <>
          <p className="text-xs font-medium text-slate-700">Auxiliar {query.data.account.code} · {query.data.account.currency}</p>
          <BankStatementTable focusedMatch reconData={query.data} isReadOnlyClient isPeriodLocked={false}
            isCreatePolizaPending={false} isUnmatchPending={false} onUnmatchBankLine={() => undefined} />
        </>)}
  </>;
}
