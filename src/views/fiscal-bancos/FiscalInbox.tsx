import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { fiscalReviews } from '../../lib/bank-review';
import type { FiscalReview, Period } from '../../lib/bank-review';

const btn = 'rounded-lg border border-slate-400 px-3 py-2 text-sm font-semibold disabled:opacity-50';
const field = 'rounded-lg border border-slate-300 p-2 text-sm';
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
    <details className="rounded-xl border p-4">
      <summary>Dictámenes del despacho · {pendiente ?? '—'} pendientes</summary>
      <p className="my-2 text-sm">
        Una póliza puede estar contabilizada con dictamen pendiente. El cierre fiscal requiere resolverlos todos.
      </p>
      {(q.error || save.error) && <p role="alert">{(q.error ?? save.error)?.message}</p>}
      {q.isPending && <p role="status">Consultando documentos y dictámenes…</p>}
      {q.data?.length === 0 && <p role="status">Sin documentos para dictaminar en este periodo.</p>}
      {!!pendiente && <p className="mb-2 text-sm font-medium text-amber-900">
        Cierre fiscal bloqueado. El contador del despacho debe resolver los dictámenes pendientes.
      </p>}
      <div className="max-h-56 divide-y overflow-auto">
        {q.data?.map((x) => (
          <button key={x.document} onClick={() => setRow(x)} className="block w-full py-2 text-left text-sm">
            {x.emisor_nombre} · {x.folio} · {x.total} {x.moneda} · {x.versioned ? 'Contabilizada en libro de prueba' : x.poliza_id ? 'Contabilizada' : 'Sin póliza'} ·{' '}
            {x.decision} {x.percentage === null ? '' : x.percentage + '%'}
          </button>
        ))}
      </div>
      {row && (
        <form
          key={row.document}
          className="flex flex-wrap gap-3 py-3"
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
          <p className="w-full">
            {row.emisor_nombre} · {row.folio} · {row.reason}
          </p>
          <p className="w-full break-words text-sm">{row.versioned
            ? 'Póliza del libro de prueba ' + row.poliza_id + '. Revisa el dictamen sin volver a registrar la compra.'
            : row.poliza_id
            ? 'Póliza vinculada ' + row.poliza_id + '. Coteja el soporte y evita registrar dos veces la compra.'
            : 'Sin póliza vinculada. Busca el documento y los asientos previos antes de capturar la compra.'}</p>
          <label>
            Naturaleza{' '}
            <select
              className={field}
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
          <label>
            Dictamen{' '}
            <select className={field} name="decision" defaultValue={row.decision}>
              {['Pendiente', 'Procedente', 'Parcial', 'Improcedente', 'No aplica'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            % si es parcial{' '}
            <input className={field} type="number" name="percentage" step="0.01" min="0.01" max="99.99" />
          </label>
          <input
            className={field}
            name="reason"
            aria-label="Fundamento fiscal"
            required
            placeholder="Fundamento y soporte"
          />
          <button className={btn} disabled={save.isPending}>
            Guardar dictamen
          </button>
        </form>
      )}
    </details>
  );
}
