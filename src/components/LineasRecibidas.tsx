import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from './ui';
import type { BankPeriod } from '../lib/bank-review';
import { downloadBlobFile } from '../lib/formatters';
import { receivedLines, type InboxScope, type BankDocument } from '../lib/librecarga/recepcion-bancaria';
import { statementLines, type StatementReceipt } from '../lib/librecarga/estados';

const options = { retry: false, retryOnMount: false, gcTime: 0, refetchOnWindowFocus: false };
const pageSize = 25;
const amount = (value: number, currency: string) =>
  value.toLocaleString('es-MX', { style: 'currency', currency, currencyDisplay: 'code' });

type Detail = { scope: BankPeriod; item: StatementReceipt };
type InboxDetail = { inbox: true; scope: InboxScope; item: BankDocument };
export function LineasRecibidas(props: (Detail & { inbox?: false }) | InboxDetail) {
  const { scope, item } = props;
  const [page, setPage] = useState(0);
  const rows = useQuery({
    ...options, queryKey: props.inbox ? ['erp27-inbox-lines', scope, item.id, item.version, item.support] :
      ['erp27-lines', scope, item.id, item.version],
    queryFn: ({ signal }) => props.inbox ? receivedLines(props.scope, props.item, signal) :
      statementLines(props.scope, props.item, signal),
  });
  if (rows.isError) return <p role="alert">No se pudieron comprobar las líneas de esta versión.{' '}
    <button type="button" className="underline" onClick={() => void rows.refetch()}>Reintentar</button></p>;
  if (!rows.data) return <p role="status">Consultando las líneas…</p>;
  return <>
    {props.inbox && <Button size="sm" variant="secondary" onClick={() => downloadBlobFile(
      'Movimientos-' + item.from + '-v' + item.version + '.json',
      JSON.stringify({ id: item.id, version: item.version, currency: item.currency, support: item.support, lines: rows.data }),
      'application/json')}>Descargar movimientos</Button>}
    <div className="overflow-x-auto">
      <table className="bank-cards w-full text-left">
        <caption className="sr-only">Movimientos del estado bancario, versión {item.version}</caption>
        <thead><tr><th>Fecha</th><th>Página PDF</th><th>Referencia</th><th>Descripción</th><th className="text-right">Importe</th></tr></thead>
        <tbody>{rows.data.slice(page * pageSize, (page + 1) * pageSize).map(line =>
          <tr key={line.id} className="border-t border-slate-200">
            <td className="whitespace-nowrap py-2 pr-3">{line.date}</td><td><span className="md:hidden">PDF pág. </span>{line.page}</td>
            <td className="max-w-40 wrap-anywhere pr-3">{line.reference && <span className="md:hidden">Ref. </span>}{line.reference || 'Sin referencia'}</td>
            <td className="max-w-72 wrap-anywhere pr-3">{line.description}</td>
            <td className="whitespace-nowrap text-right tabular-nums">{amount(line.amount, item.currency)}</td>
          </tr>)}</tbody>
      </table>
    </div>
    {rows.data.length > pageSize && <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
      <span aria-live="polite">Página {page + 1} de {Math.ceil(rows.data.length / pageSize)}</span>
      <Button size="sm" variant="secondary" disabled={(page + 1) * pageSize >= rows.data.length}
        onClick={() => setPage(page + 1)}>Siguiente</Button>
    </div>}
  </>;
}
