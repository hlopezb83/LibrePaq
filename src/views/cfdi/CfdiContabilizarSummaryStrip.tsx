import { StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { CfdiDocument } from '../../shared/types';

export function CfdiContabilizarSummaryStrip({ selectedCfdi }: { selectedCfdi: CfdiDocument }) {
  const totalRet = (selectedCfdi.isrRetenido || 0) + (selectedCfdi.ivaRetenido || 0);
  const descuento = selectedCfdi.descuento || 0;
  const colsClass = descuento > 0 ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6' : 'grid-cols-2 sm:grid-cols-5';

  return (
    <div className={`p-4 rounded-xl bg-slate-50 border border-slate-200 grid ${colsClass} gap-3 text-xs`}>
      <div>
        <div className="text-slate-600">Tipo CFDI</div>
        <div className="font-bold text-slate-900 mt-0.5 flex flex-wrap items-center gap-1">
          <span>
            {selectedCfdi.tipoComprobante === 'P'
              ? 'REP 2.0 Pago'
              : `${selectedCfdi.direction} (${selectedCfdi.metodoPago})`}
          </span>
          {selectedCfdi.tipoCambioInvalido === true ? (
            <StatusBadge tone="red" shape="tag" className="font-mono">
              {(selectedCfdi.moneda || 'MXN').toUpperCase()} · TC inválido
            </StatusBadge>
          ) : (
            selectedCfdi.moneda &&
            selectedCfdi.moneda.toUpperCase() !== 'MXN' && (
              <StatusBadge tone="blue" shape="tag" className="font-mono">
                {selectedCfdi.moneda.toUpperCase()} · TC {(selectedCfdi.tipoCambio || 1).toFixed(4)}
              </StatusBadge>
            )
          )}
          {selectedCfdi.isForeignNoCfdi && (
            <StatusBadge tone="purple" shape="tag">
              Sin CFDI
            </StatusBadge>
          )}
        </div>
      </div>
      <div>
        <div className="text-slate-600">Base / Subtotal</div>
        <div className="font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
          {formatCurrency(selectedCfdi.subtotal)}
        </div>
      </div>
      {descuento > 0 && (
        <div>
          <div className="text-slate-600">(-) Descuento</div>
          <div className="font-mono font-bold text-amber-800 mt-0.5 tabular-nums">
            -{formatCurrency(descuento)}
          </div>
        </div>
      )}
      <div>
        <div className="text-slate-600">IVA Trasladado</div>
        <div className="font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
          {formatCurrency(selectedCfdi.ivaTrasladado)}
        </div>
      </div>
      <div>
        <div className="text-slate-600">Retenciones</div>
        <div className={`font-mono font-bold mt-0.5 tabular-nums ${totalRet > 0 ? 'text-red-700' : 'text-slate-700'}`}>
          {totalRet > 0 ? `-${formatCurrency(totalRet)}` : formatCurrency(0)}
        </div>
      </div>
      <div>
        <div className="text-slate-600">Total Neto</div>
        <div className="font-mono font-bold text-blue-800 mt-0.5 tabular-nums">
          {formatCurrency(selectedCfdi.total)}
        </div>
      </div>
    </div>
  );
}
