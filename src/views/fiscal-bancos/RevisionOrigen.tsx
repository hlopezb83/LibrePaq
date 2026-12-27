import { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { getButtonClasses } from '../../components/ui';
import { linkedPolizaSearch } from '../../lib/linked-poliza';
import { OriginalBancario } from '../../components/OriginalBancario';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { BankReconciliationResponse, BankStatementLine } from '../../shared/types';
import { z } from 'zod';
import { original, reviewPeriods, reviewUuid, sourceGroup } from './consultaPorUuid';

const Preview = lazy(async () => ({
  default: (await import('../cfdi/preview/CfdiInvoicePreviewModal')).CfdiInvoicePreviewModal,
}));
const fiscalId = z.guid();
const options = { retry: false, gcTime: 0, refetchOnWindowFocus: false };
type Props = { data: BankReconciliationResponse; actor: string; rows: BankStatementLine[]; close: () => void };

export function RevisionOrigen(props: Props) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { panel.current?.focus(); }, []);
  const group = sourceGroup(props.data, props.rows);
  return <section ref={panel} tabIndex={-1} className="m-3 rounded-2xl border border-blue-200 bg-blue-50 p-3.5 text-xs text-blue-950" aria-label="Revisar origen">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong className="font-bold">Revisar origen · Solo consulta</strong>
      <button type="button" onClick={props.close} className={getButtonClasses('ghost', 'sm', 'text-blue-900 hover:bg-blue-100')}>Cerrar revisión</button>
    </div>
    {group ? <Search {...props} group={group} /> :
      <p role="status" className="mt-1 text-xs">Para revisar un comprobante, elige retiros o depósitos pendientes de una misma cuenta y mes.</p>}
  </section>;
}

function Search({ group, data, actor }: Props & { group: NonNullable<ReturnType<typeof sourceGroup>> }) {
  const [input, change] = useState('');
  const [uuid, submit] = useState('');
  const [preview, open] = useState(false);
  const { year, month, rows, debit, amount } = group;
  const scope = { company: data.account.companyId, account: data.account.id, year, month, actor };
  const pdf = useQuery({ ...options, queryKey: ['erp27-lines', scope, 'origin', rows.map(r => r.id)],
    queryFn: ({ signal }) => original(scope, data, signal) });
  const lookup = useQuery({ ...options, enabled: !!uuid,
    queryKey: ['polizas', scope.company, 'review-uuid', scope, data.ejercicio, data.periodo, uuid, debit, amount],
    queryFn: () => reviewUuid(data, group, uuid) });
  const valid = fiscalId.safeParse(input.trim()).success;
  const result = lookup.isSuccess && !lookup.isFetching && uuid ? lookup.data : undefined;
  const pages = [...new Set(rows.map(r => pdf.data?.pages.get(r.id)))];
  const periods = reviewPeriods(group, data).map(p => String(p.month).padStart(2, '0') + '/' + p.year);
  return <div className="mt-2 space-y-2.5 text-xs">
    <p className="font-semibold">{rows.length} {debit ? 'retiro' : 'depósito'}{rows.length > 1 ? 's' : ''} · <span className="font-mono tabular-nums">{formatCurrency(amount)} MXN</span></p>
    <ul className="max-h-28 divide-y divide-blue-100 overflow-auto rounded-lg border border-blue-200/80 bg-white/70 px-2.5 py-1 text-xs">
      {rows.map(r => <li key={r.id} className="py-1"><span className="font-mono tabular-nums">{formatShortDate(r.fecha)}</span> · {r.descripcion} · <span className="font-mono tabular-nums font-semibold">{formatCurrency(r.cargoBanco || r.abonoBanco)}</span></li>)}
    </ul>
    {pdf.isPending ? <p role="status" className="text-xs">Consultando el original…</p> : pdf.isError ?
      <button type="button" className={getButtonClasses('secondary', 'sm')} onClick={() => void pdf.refetch()}>Reintentar consulta del original</button> :
      pdf.data && pages.length === 1 && pages[0] ?
        <div className="space-y-1">Estado de <span className="font-mono tabular-nums">{periods[0]}</span> · pág. <span className="font-mono tabular-nums">{pages[0]}</span><OriginalBancario scope={scope} item={pdf.data.item} page={pages[0]} /></div> :
        <p className="text-xs">Sin página única verificada para la selección. Revisa el estado en Integraciones.</p>}
    <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={e => {
      e.preventDefault();
      if (valid) submit(input.trim().toUpperCase());
    }}>
      <label className="grid min-w-0 gap-1 font-semibold sm:flex-1">UUID del CFDI
        <textarea rows={2} spellCheck={false} autoCapitalize="none"
          className="field-sizing-content min-h-10 max-h-20 w-full min-w-0 resize-none rounded-lg border border-blue-300 bg-white px-2.5 py-2 font-mono text-xs leading-5 break-all text-slate-900 placeholder:text-slate-400"
          value={input} onKeyDown={e => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (valid && !lookup.isFetching) e.currentTarget.form?.requestSubmit();
          }}
          onChange={e => { change(e.target.value); submit(''); open(false); }} placeholder="Pega el UUID de la factura o del REP" />
      </label>
      <button type="submit" className={getButtonClasses('primary', 'sm', 'min-h-10')} disabled={!valid || lookup.isFetching}>
        Buscar póliza existente
      </button>
    </form>
    <p className="text-xs text-blue-900">{input && !valid && 'Escribe el UUID completo. '}Meses de búsqueda · <span className="font-mono tabular-nums">{periods.join(', ')}</span></p>
    {uuid && lookup.isFetching ? <p role="status" className="text-xs">Consultando comprobante y póliza…</p> : uuid && lookup.isError ?
      <button type="button" className={getButtonClasses('secondary', 'sm')} onClick={() => void lookup.refetch()}>Reintentar búsqueda del UUID</button> :
      result?.entry ? <div role="status" className="space-y-1.5 rounded-xl border border-blue-200 bg-white p-3 text-xs">
        <strong>{result.entry.tipo} <span className="font-mono">{result.entry.folio}</span> · <span className="font-mono tabular-nums">{formatShortDate(result.entry.fecha)}</span></strong>
        {result.related && <div className="space-y-1 [overflow-wrap:anywhere]">
          <p>REP <span className="font-mono">{result.doc.serie}{result.doc.folio}</span> · Factura <span className="font-mono">{result.related.invoice.serie}{result.related.invoice.folio}</span></p>
          <div className="flex flex-wrap gap-x-4 text-blue-800">
            <Link to="/polizas" search={linkedPolizaSearch(result.entry)} target="_blank" rel="noopener"
              className="py-1.5 font-semibold underline underline-offset-2">Abrir {debit ? 'egreso' : 'ingreso'} {result.entry.folio}<span className="sr-only"> en otra pestaña</span></Link>
            {result.related.journal && <Link to="/polizas" search={linkedPolizaSearch(result.related.journal)}
              target="_blank" rel="noopener" className="py-1.5 font-semibold underline underline-offset-2">
              Abrir diario {result.related.journal.folio}<span className="sr-only"> en otra pestaña</span>
            </Link>}
          </div>
        </div>}
        <p className="text-slate-600">{result.pending ? 'Contrapartida pendiente de clasificación en 999-99-999. Revisa con Contabilidad.' :
          'Revisa la contrapartida en Libros antes de conciliar.'} Esta consulta no confirma cruces.</p>
        <button type="button" className={getButtonClasses('secondary', 'sm')} aria-haspopup="dialog" onClick={() => open(true)}>Revisar póliza y CFDI</button>
      </div> : result && <p role="status" className="text-xs">{result.message}</p>}
    {preview && result?.doc && <Suspense fallback={<p role="status" className="text-xs">Abriendo comprobante…</p>}>
      <Preview cfdi={result.doc} bankTab="POLIZA" isReadOnlyClient onClose={() => open(false)} />
    </Suspense>}
  </div>;
}
