import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { getButtonClasses } from '../../components/ui';
import { fiscalReviews } from '../../lib/bank-review';
import type { FiscalReview, Period } from '../../lib/bank-review';

const inputClass = 'mt-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500';
const selectClass = `${inputClass} erp-select-standalone`;
export function FiscalInbox({ scope, refresh }: { scope: Period; refresh: () => void }) {
  const q = useQuery({ queryKey: ['erp27-fiscal', scope], queryFn: () => fiscalReviews(scope), retry: false });
  const [row, setRow] = useState<FiscalReview>();
  const save = useMutation({
    mutationFn: (data: Record<string, string>) => fiscalReviews(scope, data),
    onSettled: async () => {
      setRow(undefined);
      await q.refetch();
      refresh();
    },
  });
  const pendiente = q.data?.filter((x) => x.decision === 'Pendiente').length;
  return (
    <details className="rounded-2xl border border-slate-300/90 bg-white p-4 text-xs text-slate-800 shadow-2xs">
      <summary className="cursor-pointer text-xs sm:text-sm font-bold text-slate-900">Dictámenes del despacho · <span className="font-mono tabular-nums">{pendiente ?? '—'}</span> pendientes</summary>
      <p className="my-2 text-xs leading-relaxed text-slate-600">
        Una póliza puede estar contabilizada con dictamen pendiente. El cierre fiscal requiere resolverlos todos.
      </p>
      {(q.error || save.error) && <p role="alert" className="mb-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">{(q.error ?? save.error)?.message}</p>}
      {q.isPending && <p role="status" className="text-xs text-slate-600">Consultando documentos y dictámenes…</p>}
      {q.data?.length === 0 && <p role="status" className="text-xs text-slate-600">Sin documentos para dictaminar en este periodo.</p>}
      {!!pendiente && <p className="mb-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950">
        Cierre fiscal bloqueado. El contador del despacho debe resolver los dictámenes pendientes.
      </p>}
      <div className="max-h-56 divide-y divide-slate-200 overflow-auto">
        {q.data?.map((x) => (
          <button key={x.document} onClick={() => setRow(x)} className="block w-full cursor-pointer py-2 px-1 text-left text-xs text-slate-800 hover:bg-slate-50">
            <span className="font-semibold text-slate-900">{x.emisor_nombre}</span> · <span className="font-mono">{x.folio}</span> · <span className="font-mono tabular-nums">{x.total} {x.moneda}</span> · {x.versioned ? 'Contabilizada en libro de prueba' : x.poliza_id ? 'Contabilizada' : 'Sin póliza'} ·{' '}
            <span className="font-semibold">{x.decision}</span> {x.percentage === null ? '' : <span className="font-mono tabular-nums">{x.percentage}%</span>}
          </button>
        ))}
      </div>
      {row && (
        <form
          key={row.document}
          className="mt-3 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-xs"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            save.mutate({
              document: row.document,
              version: row.version,
              nature: String(data.get('nature')),
              decision: String(data.get('decision')),
              reason: String(data.get('reason')),
              percentage: String(data.get('percentage') || ''),
            });
          }}
        >
          <p className="w-full font-semibold text-slate-900">
            {row.emisor_nombre} · <span className="font-mono">{row.folio}</span> · <span className="font-normal text-slate-600">{row.reason}</span>
          </p>
          <p className="w-full break-words text-xs text-slate-600">{row.versioned
            ? 'Póliza del libro de prueba ' + row.poliza_id + '. Revisa el dictamen sin volver a registrar la compra.'
            : row.poliza_id
            ? 'Póliza vinculada ' + row.poliza_id + '. Coteja el soporte y evita registrar dos veces la compra.'
            : 'Sin póliza vinculada. Busca el documento y los asientos previos antes de capturar la compra.'}</p>
          <label className="text-xs font-semibold text-slate-700">
            Naturaleza{' '}
            <select
              className={selectClass}
              required
              name="nature"
              defaultValue={row.nature === 'Por identificar' ? '' : row.nature}
            >
              <option value="">Seleccionar</option>
              {['Costo', 'Gasto', 'Anticipo', 'Activo', 'Préstamo', 'Traspaso', 'Terceros', 'Otro'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-700">
            Dictamen{' '}
            <select className={selectClass} name="decision" defaultValue={row.decision}>
              {['Pendiente', 'Procedente', 'Parcial', 'Improcedente', 'No aplica'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-700">
            % si es parcial{' '}
            <input className={`${inputClass} w-28 font-mono tabular-nums`} type="number" name="percentage" step="0.01" min="0.01" max="99.99" />
          </label>
          <input
            className={`${inputClass} min-w-52 flex-1`}
            name="reason"
            aria-label="Fundamento fiscal"
            required
            placeholder="Fundamento y soporte"
          />
          <button className={getButtonClasses('primary', 'sm')} disabled={save.isPending}>
            Guardar dictamen
          </button>
        </form>
      )}
    </details>
  );
}
