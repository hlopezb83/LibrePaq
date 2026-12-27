import { useState } from 'react';
import { OriginalBancario } from '../../components/OriginalBancario';
import { useQuery } from '@tanstack/react-query';
import { AlertBanner, Button, LoadingState, SectionCard, StatusBadge } from '../../components/ui';
import type { BankPeriod } from '../../lib/bank-review';
import { LineasRecibidas } from '../../components/LineasRecibidas';
import { monthCovered, statementHistory, type StatementReceipt } from '../../lib/librecarga/estados';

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

function Receipt({ scope, item, previous }: Detail & { previous: StatementReceipt[] }) {
  const [version, change] = useState(item.version);
  const [showPdf, show] = useState(false);
  const [expanded, expand] = useState(false);
  const selected = previous.find(x => x.version === version) ?? item;
  const current = selected.version === item.version;
  return <article className="min-w-0 space-y-2 border-t border-slate-200 pt-3 text-xs text-slate-800">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="font-semibold text-slate-900"><span className="font-mono tabular-nums">{item.from}</span> al <span className="font-mono tabular-nums">{item.to}</span> · <span className="font-mono">{item.currency}</span></h4>
      <StatusBadge tone={item.status === 'verified' ? 'emerald' : 'amber'}>
        {labels[item.status]} · Versión vigente {item.version}
      </StatusBadge>
    </div>
    <p className="text-xs leading-relaxed text-slate-600">{guidance[item.status]}</p>
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" variant="secondary" aria-expanded={showPdf} onClick={() => show(!showPdf)}>
        {showPdf ? 'Ocultar original' : 'Ver PDF original'}
      </Button>
      {previous.length > 0 && <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">Consultar versión{' '}
        <select value={version} className="erp-select-standalone rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
          onChange={event => { change(Number(event.target.value)); expand(false); }}>
          {[item, ...previous].map(row => <option key={row.version} value={row.version}>
            {row.version} · {labels[row.status]}
          </option>)}
        </select>
      </label>}
    </div>
    {showPdf && <OriginalBancario scope={scope} item={item} />}
    <p className="text-xs text-slate-600">
      {!current && <strong className="text-slate-800">Versión anterior, sólo consulta. </strong>}
      Recibida el <span className="font-mono tabular-nums">{new Date(selected.receivedAt).toLocaleString('es-MX')}</span> · <span className="font-mono tabular-nums">{selected.count}</span> movimientos
    </p>
    {(selected.status === 'review' || selected.status === 'verified') && <div className="flex flex-wrap items-center gap-3 text-xs">
      <span>Saldo inicial <strong className="font-mono tabular-nums text-slate-900">{amount(selected.opening, selected.currency)}</strong></span>
      <span>Saldo final <strong className="font-mono tabular-nums text-slate-900">{amount(selected.closing, selected.currency)}</strong></span>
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
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
      <p>El PDF se comparte aun con los envíos contables en pausa. Evita volver a cargar los mismos movimientos.</p>
      <Button variant="secondary" size="sm" disabled={query.isFetching}
        onClick={() => { void query.refetch(); refresh?.(); }}>Actualizar recepción</Button>
    </div>
    {query.isError ? <AlertBanner tone="danger" liveMode="alert">No se pudo comprobar la recepción. Revisa tus permisos y vuelve a actualizar.</AlertBanner> :
      query.isPending ? <LoadingState title="Consultando estados de cuenta…" className="border-0! shadow-none!" bodyClassName="py-4!" /> :
      groups.size === 0 ? <p className="text-xs text-slate-600">Sin acuse para este auxiliar en P{String(scope.month).padStart(2, '0')}/{scope.year}. Para partidas anteriores, consulta el estado del mes del movimiento.</p> :
      Array.from(groups.values(), ([item, ...previous]) => item &&
        <Receipt key={item.id + ':' + item.version} scope={scope} item={item} previous={previous} />)}
  </SectionCard>;
}
