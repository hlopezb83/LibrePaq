import { useState } from 'react';
import { OriginalBancario } from '../../components/OriginalBancario';
import { useQuery } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import type { BankPeriod } from '../../lib/bank-review';
import { downloadBlobFile } from '../../lib/formatters';
import { receivedLines, type InboxScope, type BankDocument } from '../../lib/librecarga/recepcion-bancaria';
import { monthCovered, statementHistory, statementLines, type StatementReceipt } from '../../lib/librecarga/estados';

const labels = {
  received: 'PDF recibido', review: 'Revisar en LibreCarga', verified: 'Lectura verificada', withdrawn: 'Retirado en LibreCarga',
};
const guidance = {
  received: 'Aún falta la lectura. Consulta el procesamiento en LibreCarga.',
  review: 'La lectura necesita revisión en LibreCarga. Hasta verificarla, las líneas están fuera de conciliación.',
  verified: 'Revisa la incorporación en Integraciones → LibreCarga → Estados bancarios. Cada cruce requiere confirmación.',
  withdrawn: 'El PDF y los acuses se conservan sólo para consulta. Consulta el motivo en LibreCarga y comprueba allí la carga del estado correcto.',
};
const options = { retry: false, retryOnMount: false, gcTime: 0, refetchOnWindowFocus: false };
const pageSize = 25;
const amount = (value: number | null, currency: string) => value === null ? 'Pendiente' :
  value.toLocaleString('es-MX', { style: 'currency', currency, currencyDisplay: 'code' });

export function useEstadosLibreCarga(scope?: BankPeriod) {
  const query = useQuery({
    ...options,
    queryKey: ['erp27-statements', scope],
    enabled: !!scope,
    queryFn: ({ signal }) => scope ? statementHistory(scope, signal) : [],
  });
  return { query, covered: !!scope && !!query.data && monthCovered(scope, query.data) };
}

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
      <table className="w-full text-left">
        <caption className="sr-only">Movimientos del estado bancario, versión {item.version}</caption>
        <thead><tr><th>Fecha</th><th>Página PDF</th><th>Referencia</th><th>Descripción</th><th className="text-right">Importe</th></tr></thead>
        <tbody>{rows.data.slice(page * pageSize, (page + 1) * pageSize).map(line =>
          <tr key={line.id} className="border-t border-slate-200">
            <td className="whitespace-nowrap py-2 pr-3">{line.date}</td><td>{line.page}</td>
            <td className="max-w-40 wrap-anywhere pr-3">{line.reference || 'Sin referencia'}</td>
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

function Receipt({ scope, item, previous }: Detail & { previous: StatementReceipt[] }) {
  const [version, change] = useState(item.version);
  const [showPdf, show] = useState(false);
  const [expanded, expand] = useState(false);
  const selected = previous.find(x => x.version === version) ?? item;
  const current = selected.version === item.version;
  return <article className="min-w-0 space-y-2 border-t border-slate-200 pt-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold">{item.from} al {item.to} · {item.currency}</h4>
      <span className={item.status === 'verified' ? 'text-emerald-800' : 'text-amber-900'}>
        {labels[item.status]} · Versión vigente {item.version}
      </span>
    </div>
    <p>{guidance[item.status]}</p>
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" variant="secondary" aria-expanded={showPdf} onClick={() => show(!showPdf)}>
        {showPdf ? 'Ocultar original' : 'Ver PDF original'}
      </Button>
      {previous.length > 0 && <label>Consultar versión{' '}
        <select value={version} className="rounded-lg border border-slate-300 p-1.5"
          onChange={event => { change(Number(event.target.value)); expand(false); }}>
          {[item, ...previous].map(row => <option key={row.version} value={row.version}>
            {row.version} · {labels[row.status]}
          </option>)}
        </select>
      </label>}
    </div>
    {showPdf && <OriginalBancario scope={scope} item={item} />}
    <p className="text-slate-700">
      {!current && <strong>Versión anterior, sólo consulta. </strong>}
      Recibida el {new Date(selected.receivedAt).toLocaleString('es-MX')} · {selected.count} movimientos
    </p>
    {(selected.status === 'review' || selected.status === 'verified') && <div className="flex flex-wrap items-center gap-3">
      <span>Saldo inicial {amount(selected.opening, selected.currency)}</span>
      <span>Saldo final {amount(selected.closing, selected.currency)}</span>
      {selected.count > 0 && <Button size="sm" variant="secondary" aria-expanded={expanded}
        onClick={() => expand(!expanded)}>{expanded ? 'Ocultar movimientos' : 'Ver movimientos'}</Button>}
    </div>}
    {expanded && <LineasRecibidas key={selected.version} scope={scope} item={selected} />}
  </article>;
}

export function EstadosLibreCarga({ scope, statements, refresh }: {
  scope: BankPeriod;
  statements: ReturnType<typeof useEstadosLibreCarga>;
  refresh?: () => void;
}) {
  const { query } = statements;
  const groups = new Map<string, StatementReceipt[]>();
  for (const row of query.data ?? []) {
    const history = groups.get(row.id);
    if (history) history.push(row);
    else groups.set(row.id, [row]);
  }
  return <SectionCard title="Estados de cuenta de LibreCarga" bodyClassName="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p>El PDF se comparte aun con los envíos contables en pausa. Evita volver a cargar los mismos movimientos.</p>
      <Button variant="secondary" size="sm" disabled={query.isFetching}
        onClick={() => { void query.refetch(); refresh?.(); }}>Actualizar recepción</Button>
    </div>
    {query.isError ? <p role="alert">No se pudo comprobar la recepción. Revisa tus permisos y vuelve a actualizar.</p> :
      query.isPending ? <p role="status">Consultando estados de cuenta…</p> :
      groups.size === 0 ? <p className="text-sm">Sin acuse asociado a este auxiliar y mes. Consulta los originales en Integraciones → LibreCarga → Estados bancarios antes de importar.</p> :
      Array.from(groups.values(), ([item, ...previous]) => item &&
        <Receipt key={item.id + ':' + item.version} scope={scope} item={item} previous={previous} />)}
  </SectionCard>;
}
