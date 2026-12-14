import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { CxcCxpDocumentRow } from '../../shared/types';

type CarteraParcialidadesProps = {
  detailRowId: string;
  row: CxcCxpDocumentRow;
};

export function CarteraParcialidades({
  detailRowId, row
}: CarteraParcialidadesProps) {
  return (
    <tr id={detailRowId} className="bg-slate-50/90">
      <td colSpan={6} className="px-6 py-3 border-t border-slate-200">
        {row.parcialidades.length === 0 ? (
          <p className="text-xs text-slate-600 italic">
            Sin complementos de pago Pago 2.0 asociados todavía a este comprobante PPD.
          </p>
        ) : (
          <div className="space-y-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 block">
              Detalle de Parcialidades (Complemento Pago 2.0)
            </span>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {row.parcialidades.map((p) => (
                <div key={`${p.paymentUuid}-${p.numParcialidad}`} className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2 text-xs min-w-0">
                  <div className="min-w-0">
                    <span className="font-bold text-slate-900 block">
                      {p.numParcialidad === 0 ? 'Nota de Crédito' : `Pago 2.0 · Parcialidad #${p.numParcialidad}`}
                    </span>
                    <span className="text-[11px] text-slate-600 block">Fecha pago: {formatShortDate(p.fechaPago)}</span>
                    <span className="font-mono text-[11px] text-slate-600 block truncate" title={p.paymentUuid}>UUID: {p.paymentUuid.slice(0, 8)}…</span>
                  </div>
                  <strong className="font-mono text-emerald-800 tabular-nums whitespace-nowrap shrink-0">
                    {formatCurrency(p.impPagadoMxn)}
                  </strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </td>
    </tr>
  );
}
