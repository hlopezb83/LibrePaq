import { useQuery } from '@tanstack/react-query';
import { AlertBanner, LoadingState } from '../../components/ui';
import { apiClient } from '../../lib/api-client';
import { cruceDeAuxiliar } from '../../lib/cruce-entre-meses';
import type { BankTarget } from '../../lib/consulta-bancaria';
import { bankEligible } from '../../shared/bank-registry';
import { bankChoiceRequired } from '../../shared/engine/add-posting-bank-choice';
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
      // Un padrón inactivo no asigna origen. El enlace solo puede identificar
      // una línea local y nunca acreditar el origen que trae la URL.
      const localOnly = !!originBank && data.account.bankSourceId === undefined &&
        !bankChoiceRequired([data.account]) && !/^102[.-]01[.-]00[12]$/.test(data.account.code.trim());
      if (!line || lines.length !== 1 || data.account.companyId !== company || data.account.id !== account ||
          data.ejercicio !== year || data.periodo !== month || line.companyId !== company || line.accountId !== account ||
          line.ejercicio !== year || line.periodo !== month || (line.currency && line.currency !== data.account.currency) ||
          (cruce && line.matchedMovementId !== cruce.movement) ||
          (originBank && data.account.bankSourceId !== originBank && !localOnly)) return null;
      const day = line.fecha.slice(0, 10);
      const date = parseCalendarDate(day);
      if (date.isoDate !== day || date.year !== year || date.month !== month || !bankEligible(data.account, day)) return null;
      const verified = localOnly && cruce ? await cruceDeAuxiliar(target, data, signal) : { statementLines: lines };
      if (!verified) return null;
      return { ...data, statementLines: verified.statementLines, bookMovements: [], localOnly };
    },
  });
  return <>
    <AlertBanner title="Modo Soporte.">
      {query.data && !query.isFetching && 'Solo se muestra el movimiento del auxiliar de LibrePaq. '}
      {query.data?.localOnly && !query.isFetching && 'El padrón bancario está inactivo. No se verificó el origen en LibreCarga. '}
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
