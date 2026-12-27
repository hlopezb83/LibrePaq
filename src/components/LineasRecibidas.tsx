import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertBanner, Button, getButtonClasses, LoadingState, TableShell } from './ui';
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
  if (rows.isError) return <AlertBanner tone="danger" liveMode="alert" action={
    <button type="button" className={getButtonClasses('danger-outline', 'sm')} onClick={() => void rows.refetch()}>Reintentar</button>
  }>No se pudieron comprobar las líneas de esta versión.</AlertBanner>;
  if (!rows.data) return <LoadingState title="Consultando las líneas…" className="border-0! shadow-none!" bodyClassName="py-4!" />;
  return <>
    {props.inbox && <Button size="sm" variant="secondary" title="Respaldo técnico (.json)" onClick={() => downloadBlobFile(
      'Movimientos-' + item.from + '-v' + item.version + '.json',
      JSON.stringify({ id: item.id, version: item.version, currency: item.currency, support: item.support, lines: rows.data }),
      'application/json')}>Descargar movimientos</Button>}
    <TableShell caption={`Movimientos del estado bancario, versión ${item.version}`} tableClassName="bank-cards text-xs">
      <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-600">
        <tr><th className="py-2 pr-3">Fecha</th><th className="py-2 pr-3">Página PDF</th><th className="py-2 pr-3">Referencia</th><th className="py-2 pr-3">Descripción</th><th className="py-2 text-right">Importe</th></tr>
      </thead>
      <tbody>{rows.data.slice(page * pageSize, (page + 1) * pageSize).map(line =>
        <tr key={line.id} className="border-t border-slate-200">
          <td className="whitespace-nowrap py-2 pr-3 font-mono tabular-nums">{line.date}</td>
          <td className="py-2 pr-3 font-mono tabular-nums"><span className="md:hidden font-sans">PDF pág. </span>{line.page}</td>
          <td className="max-w-40 wrap-anywhere py-2 pr-3 font-mono">{line.reference && <span className="md:hidden font-sans">Ref. </span>}{line.reference || <span className="font-sans text-slate-500">Sin referencia</span>}</td>
          <td className="max-w-72 wrap-anywhere py-2 pr-3">{line.description}</td>
          <td className="whitespace-nowrap py-2 text-right font-mono tabular-nums font-semibold">{amount(line.amount, item.currency)}</td>
        </tr>)}</tbody>
    </TableShell>
    {rows.data.length > pageSize && <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
      <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
      <span aria-live="polite" className="font-mono tabular-nums">Página {page + 1} de {Math.ceil(rows.data.length / pageSize)}</span>
      <Button size="sm" variant="secondary" disabled={(page + 1) * pageSize >= rows.data.length}
        onClick={() => setPage(page + 1)}>Siguiente</Button>
    </div>}
  </>;
}
