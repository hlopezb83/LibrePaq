import { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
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
  return <section ref={panel} tabIndex={-1} className="m-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950" aria-label="Revisar origen">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong>Revisar origen · Solo consulta</strong>
      <button type="button" onClick={props.close} className="font-semibold underline">Cerrar revisión</button>
    </div>
    {group ? <Search {...props} group={group} /> :
      <p role="status">Para revisar un comprobante, elige retiros o depósitos pendientes de una misma cuenta y mes.</p>}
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
  return <div className="mt-1 space-y-2">
    <p className="font-semibold">{rows.length} {debit ? 'retiro' : 'depósito'}{rows.length > 1 ? 's' : ''} · {formatCurrency(amount)} MXN</p>
    <ul className="max-h-28 overflow-auto text-xs">
      {rows.map(r => <li key={r.id}>{formatShortDate(r.fecha)} · {r.descripcion} · {formatCurrency(r.cargoBanco || r.abonoBanco)}</li>)}
    </ul>
    {pdf.isPending ? <p role="status">Consultando el original…</p> : pdf.isError ?
      <button type="button" className="underline" onClick={() => void pdf.refetch()}>Reintentar consulta del original</button> :
      pdf.data && pages.length === 1 && pages[0] ?
        <div>Estado de {periods[0]} · pág. {pages[0]}<OriginalBancario scope={scope} item={pdf.data.item} page={pages[0]} /></div> :
        <p>Sin página única verificada para la selección. Revisa el estado en Integraciones.</p>}
    <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={e => {
      e.preventDefault();
      if (valid) submit(input.trim().toUpperCase());
    }}>
      <label className="grid min-w-0 gap-1 sm:flex-1">UUID del CFDI
        <textarea rows={2} spellCheck={false} autoCapitalize="none"
          className="field-sizing-content min-h-10 max-h-20 w-full min-w-0 resize-none rounded-lg border border-blue-300 bg-white p-2 font-mono text-sm leading-5 break-all placeholder:text-slate-500"
          value={input} onKeyDown={e => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (valid && !lookup.isFetching) e.currentTarget.form?.requestSubmit();
          }}
          onChange={e => { change(e.target.value); submit(''); open(false); }} placeholder="Pega el UUID de la factura o del REP" />
      </label>
      <button type="submit" className="min-h-10 rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white disabled:opacity-60" disabled={!valid || lookup.isFetching}>
        Buscar póliza existente
      </button>
    </form>
    <p className="text-xs">{input && !valid && 'Escribe el UUID completo. '}Meses de búsqueda · {periods.join(', ')}</p>
    {uuid && lookup.isFetching ? <p role="status">Consultando comprobante y póliza…</p> : uuid && lookup.isError ?
      <button type="button" className="underline" onClick={() => void lookup.refetch()}>Reintentar búsqueda del UUID</button> :
      result?.entry ? <div role="status" className="space-y-1 rounded-lg bg-white p-2">
        <strong>{result.entry.tipo} {result.entry.folio} · {formatShortDate(result.entry.fecha)}</strong>
        {result.related && <div className="space-y-1 [overflow-wrap:anywhere]">
          <p>REP {result.doc.serie}{result.doc.folio} · Factura {result.related.invoice.serie}{result.related.invoice.folio}</p>
          <div className="flex flex-wrap gap-x-4 text-blue-800">
            <Link to="/polizas" search={linkedPolizaSearch(result.entry)} target="_blank" rel="noopener"
              className="py-2 font-semibold underline">Abrir {debit ? 'egreso' : 'ingreso'} {result.entry.folio}<span className="sr-only"> en otra pestaña</span></Link>
            {result.related.journal && <Link to="/polizas" search={linkedPolizaSearch(result.related.journal)}
              target="_blank" rel="noopener" className="py-2 font-semibold underline">
              Abrir diario {result.related.journal.folio}<span className="sr-only"> en otra pestaña</span>
            </Link>}
          </div>
        </div>}
        <p>{result.pending ? 'Contrapartida pendiente de clasificación en 999-99-999. Revisa con Contabilidad.' :
          'Revisa la contrapartida en Libros antes de conciliar.'} Esta consulta no confirma cruces.</p>
        <button type="button" className="font-semibold underline" aria-haspopup="dialog" onClick={() => open(true)}>Revisar póliza y CFDI</button>
      </div> : result && <p role="status">{result.message}</p>}
    {preview && result?.doc && <Suspense fallback={<p role="status">Abriendo comprobante…</p>}>
      <Preview cfdi={result.doc} bankTab="POLIZA" isReadOnlyClient onClose={() => open(false)} />
    </Suspense>}
  </div>;
}
