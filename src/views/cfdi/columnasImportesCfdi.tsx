import { StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { type CfdiSortField } from '../../lib/services/cfdi-display.helpers';
import { columnHelper } from './cfdiColumnasBase';
import type { UseCfdiColumnsProps } from './useCfdiColumns';

type Props = Pick<UseCfdiColumnsProps,
  'onToggleSort'
> & {
  renderSortIcon: (field: CfdiSortField) => React.ReactNode;
};

export function columnasImportesCfdi({
  onToggleSort, renderSortIcon
}: Props) {
  return columnHelper.columns([
    columnHelper.accessor('subtotal', {
      header: () => <div className="text-right whitespace-nowrap">Base / Subt.</div>,
      cell: (info) => {
        const row = info.row.original;
        const isCancelled = row.statusSat === 'CANCELADO';
        return (
          <div className="text-right font-mono whitespace-nowrap tabular-nums">
            <div className={isCancelled ? 'line-through decoration-slate-500 text-slate-600' : 'text-slate-800'}>
              {formatCurrency(info.getValue())}
            </div>
            {row.descuento > 0 && (
              <div className="text-[10px] text-amber-700 font-normal">
                (-) Descuento {formatCurrency(row.descuento)}
              </div>
            )}
          </div>
        );
      }
    }),
    columnHelper.accessor('ivaTrasladado', {
      header: () => <div className="text-right whitespace-nowrap">IVA</div>,
      cell: (info) => (
        <div className={`text-right font-mono whitespace-nowrap tabular-nums ${info.row.original.statusSat === 'CANCELADO' ? 'line-through decoration-slate-500 text-slate-600' : 'text-slate-800'}`}>
          {formatCurrency(info.getValue())}
        </div>
      )
    }),
    columnHelper.display({
      id: 'retenciones',
      header: () => <div className="text-right whitespace-nowrap">Retenc.</div>,
      cell: (info) => {
        const row = info.row.original;
        const totalRet = row.isrRetenido + row.ivaRetenido;
        if (totalRet <= 0) {
          return <div className="text-right font-mono text-slate-600 whitespace-nowrap tabular-nums">$0.00</div>;
        }
        return (
          <div className="text-right font-mono text-red-700 font-semibold whitespace-nowrap tabular-nums">
            <div>-{formatCurrency(totalRet)}</div>
            <div className="text-[10px] text-slate-600 font-normal">
              ISR: {formatCurrency(row.isrRetenido)} | IVA: {formatCurrency(row.ivaRetenido)}
            </div>
          </div>
        );
      }
    }),
    columnHelper.accessor('total', {
      header: () => (
        <div className="flex justify-end">
          <button
            type="button"
            aria-description="Ordenable"
            onClick={() => onToggleSort?.('total')}
            className="inline-flex items-center gap-1 font-bold uppercase tracking-wider text-slate-700 hover:text-blue-800 cursor-pointer whitespace-nowrap rounded-sm focus-visible:outline-2 focus-visible:outline-blue-700"
            title="Ordenar por Total Neto"
          >
            <span>Total Neto</span> {renderSortIcon('total')}
          </button>
        </div>
      ),
      cell: (info) => {
        const row = info.row.original;
        const cur = (row.moneda || 'MXN').toUpperCase();
        const isFx = cur !== 'MXN' && cur !== 'XXX';
        return (
          <div className="text-right space-y-0.5">
            <div className={`font-mono font-bold whitespace-nowrap tabular-nums ${row.statusSat === 'CANCELADO' ? 'line-through decoration-slate-500 text-slate-600' : 'text-slate-900'}`}>
              {formatCurrency(info.getValue())}
            </div>
            {(isFx || row.isForeignNoCfdi || row.tipoCambioInvalido === true) && (
              <div className="flex items-center justify-end gap-1 flex-wrap">
                {row.tipoCambioInvalido === true ? (
                  <StatusBadge tone="red" shape="tag" className="font-mono text-[10px]">
                    {cur} · TC inválido
                  </StatusBadge>
                ) : isFx ? (
                  <StatusBadge tone="blue" shape="tag" className="font-mono text-[10px]">
                    {cur} · TC {(row.tipoCambio || 1).toFixed(2)}
                  </StatusBadge>
                ) : null}
                {row.isForeignNoCfdi && (
                  <StatusBadge tone="purple" shape="tag" className="text-[10px]">
                    {row.libreCargaReversed ? 'Sin CFDI · Revertido' : 'Sin CFDI'}
                  </StatusBadge>
                )}
              </div>
            )}
          </div>
        );
      }
    }),
  ]);
}
