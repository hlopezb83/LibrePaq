import { useQuery } from '@tanstack/react-query';
import type { BridgeData } from '../../lib/librecarga/types';
import { invoiceHistory } from '../../lib/librecarga/cobertura';
import { money } from './comun';

export function CoberturaPrevia({ company, event, coverage }: {
  company: string; event: string; coverage: NonNullable<BridgeData['costCoverage']>;
}) {
  const q = useQuery({
    queryKey: ['lc', company, 'cobertura', event], queryFn: ({signal}) => invoiceHistory(company, event, signal),
    gcTime: 0, retry: false,
  });
  return <div className="space-y-1 sm:col-span-2">
    <dt>Costo del embarque y provisiones</dt>
    <dd>Compara la provisión pendiente con el costo estimado aún sin facturar. Los importes cubiertos incluyen
      todas las facturas aprobadas del concepto.</dd>
    {q.isPending && <dd role="status">Buscando pólizas anteriores…</dd>}
    {q.isError && <dd role="alert">No se pudieron consultar las pólizas. Verifica tu acceso contable.{' '}
      <button type="button" className="underline" onClick={() => void q.refetch()}>Reintentar</button></dd>}
    {coverage.map((cost, index) => {
      const rows = q.data?.filter(row => row.source === cost.source);
      return <dd key={cost.source} className="border-t py-2">
        <strong>Concepto {index + 1}</strong>
        {cost.original != null && cost.covered != null && cost.remaining != null &&
          <p>Estimado {money(cost.original, cost.currency)} · Cubierto {money(cost.covered, cost.currency)}
            {' · '}Pendiente {money(cost.remaining, cost.currency)}</p>}
        {rows?.map(row => row.journal && row.amount != null && row.currency
          ? <p key={row.journal}>Póliza {row.folio} del {row.date} · {money(row.amount, row.currency)}</p>
          : <p key={row.source}>Sin provisión vigente ligada a este concepto. Revisa también los asientos históricos.</p>)}
        {(cost.review || rows?.some(row => row.conflict) || (rows && rows.length > 1)) &&
          <p role="alert">Antes de aprobar, revisa el devengo en la bandeja y confirma su reducción o reversión.</p>}
      </dd>;
    })}
  </div>;
}
