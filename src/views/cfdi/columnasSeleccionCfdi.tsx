import { FileText } from 'lucide-react';
import { formatShortDate } from '../../lib/formatters';
import { formatSerieFolio, type CfdiSortField } from '../../lib/services/cfdi-display.helpers';
import { columnHelper } from './cfdiColumnasBase';
import type { UseCfdiColumnsProps } from './useCfdiColumns';

type Props = Pick<UseCfdiColumnsProps,
  'selectionCount' | 'filteredCfdis' | 'selectedCfdiIds' | 'toggleSelectOne' | 'toggleSelectAll' | 'onPreviewInvoice' | 'onToggleSort' | 'verMesPago'
> & {
  shiftKeyRef: { current: boolean };
  renderSortIcon: (field: CfdiSortField) => React.ReactNode;
};

export function columnasSeleccionCfdi({
  filteredCfdis, selectionCount, selectedCfdiIds, toggleSelectOne, toggleSelectAll, onPreviewInvoice,
  onToggleSort, shiftKeyRef, renderSortIcon, verMesPago
}: Props) {
  return columnHelper.columns([
      columnHelper.display({
      id: 'select',
      header: () => {
        const allSelected = selectionCount !== undefined ? selectionCount > 0 && selectedCfdiIds.size === selectionCount :
          filteredCfdis.length > 0 &&
          filteredCfdis.every((c) => selectedCfdiIds.has(c.id));
        const someSelected = selectionCount !== undefined ? selectedCfdiIds.size > 0 : filteredCfdis.some((c) => selectedCfdiIds.has(c.id));
        return (
          <div className="flex items-center justify-center">
            <label className="erp-touch-target inline-flex items-center justify-center min-w-[32px] min-h-[32px] rounded-lg hover:bg-slate-100 cursor-pointer">
              <input
                type="checkbox"
                checked={allSelected}
                ref={(input) => {
                  if (input) {
                    input.indeterminate = !allSelected && someSelected;
                  }
                }}
                onChange={toggleSelectAll}
                className="w-4 h-4 rounded border-slate-300 accent-blue-700 cursor-pointer"
                aria-label="Seleccionar todos los comprobantes del resultado"
              />
            </label>
          </div>
        );
      },
      cell: (info) => {
        const row = info.row.original;
        const isSelected = selectedCfdiIds.has(row.id);
        return (
          <div className="flex items-center justify-center">
            <label
              className="erp-touch-target inline-flex items-center justify-center min-w-[32px] min-h-[32px] rounded-lg hover:bg-slate-100 cursor-pointer"
              title="Clic para seleccionar (Shift+Clic para rango)"
            >
              <input
                type="checkbox"
                checked={isSelected}
                onClick={(e) => {
                  shiftKeyRef.current = e.shiftKey;
                }}
                onChange={() => {
                  const useRange = shiftKeyRef.current;
                  shiftKeyRef.current = false;
                  toggleSelectOne(row.id, useRange);
                }}
                className="w-4 h-4 rounded border-slate-300 accent-blue-700 cursor-pointer"
                aria-label={`Seleccionar CFDI ${formatSerieFolio(row.serie, row.folio)}`}
              />
            </label>
          </div>
        );
      }
    }),
    columnHelper.accessor('fecha', {
      header: () => (
        <button
          type="button"
          aria-description="Ordenable"
          onClick={() => onToggleSort?.('fecha')}
          className="inline-flex items-center gap-1 font-bold uppercase tracking-wider text-slate-700 hover:text-blue-800 cursor-pointer whitespace-nowrap rounded-sm focus-visible:outline-2 focus-visible:outline-blue-700"
          title="Ordenar por fecha"
        >
          <span>Fecha / Folio</span> {renderSortIcon('fecha')}
        </button>
      ),
      cell: (info) => {
        const row = info.row.original;
        const isCancelled = row.statusSat === 'CANCELADO';
        const pago = verMesPago?.(row);
        return (
          <div>
            <button
              type="button"
              onClick={() => onPreviewInvoice(row)}
              title="Ver Representación Impresa (PDF / Factura Oficial)"
              className={`font-mono font-bold hover:underline flex items-center gap-1 cursor-pointer text-left rounded-sm focus-visible:outline-2 focus-visible:outline-blue-700 ${
                isCancelled ? 'line-through decoration-slate-500 text-slate-600' : 'text-blue-900 hover:text-blue-700'
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-blue-600 shrink-0" aria-hidden="true" />
              <span>{formatSerieFolio(row.serie, row.folio)}</span>
            </button>
            <div className="text-[11px] font-mono text-slate-600 pl-4.5 whitespace-nowrap">
              {formatShortDate(row.fecha)}
            </div>
            {(row.tipoComprobante === 'P' || row.tipoComprobante === 'N') &&
              row.fechaPago &&
              row.fechaPago !== row.fecha.slice(0, 10) && (
                <div className="text-[11px] font-mono text-blue-700 pl-4.5 whitespace-nowrap">
                  Pago: {formatShortDate(row.fechaPago)}
                </div>
              )}
            {pago && (
              <button type="button" onClick={pago.abrir}
                aria-label={`Ver ${pago.mes}, mes de pago de ${formatSerieFolio(row.serie, row.folio)}`}
                className="ml-4.5 min-h-6 cursor-pointer whitespace-nowrap rounded-sm text-xs font-medium text-blue-800 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-blue-700">
                Ver {pago.mes}
              </button>
            )}
          </div>
        );
      }
    }),
  ]);
}
