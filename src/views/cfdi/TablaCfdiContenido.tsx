import { flexRender } from '@tanstack/react-table';
import { Loader2 } from 'lucide-react';
import { TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { formatSerieFolio } from '../../lib/services/cfdi-display.helpers';
import type { useTablaCfdi } from './CfdiTable';
import { TablaCfdiVacia } from './TablaCfdiVacia';
import { c146 } from '../../components/ui/cls';

export function TablaCfdiContenido(estado: ReturnType<typeof useTablaCfdi>) {
  const {
    props, filteredCfdis, isLoading, filteredTotals, wrapperRef, sortField, sortDir, columns,
    table, rows, rowVirtualizer, virtualRows, paddingTop, paddingBottom
  } = estado;
  const count = props.vaultWindow?.count ?? filteredCfdis.length;

  return (
    <div ref={wrapperRef}>
      <span className="sr-only" aria-live="polite">
        {props.copiedUuid ? `UUID ${props.copiedUuid} copiado al portapapeles` : ''}
      </span>
      <TableShell
        caption="Comprobantes fiscales digitales en Bóveda ADD"
        stickyHeader
        isEmpty={!isLoading && count === 0}
        emptyState={
          <TablaCfdiVacia estado={estado} />
        }
        className="overflow-y-auto min-h-[320px] max-h-[min(68dvh,calc(100dvh-260px))]"
      >
        <thead className="sticky top-0 z-20">
          {table.getHeaderGroups().map((headerGroup) => (
            <tr
              key={headerGroup.id}
              className="bg-slate-50 border-b border-slate-300 text-[11px] font-bold uppercase tracking-wider text-slate-600 shadow-2xs"
            >
              {headerGroup.headers.map((header) => {
                const colId = header.column.id;
                const isActions = colId === 'actions';
                const ariaSort =
                  (colId === 'fecha' || colId === 'total') && sortField === colId
                    ? sortDir === 'asc'
                      ? 'ascending'
                      : 'descending'
                    : undefined;
                return (
                  <th
                    key={header.id}
                    scope="col"
                    aria-sort={ariaSort}
                    className={`py-2 ${colId === 'select' ? 'px-1' : 'px-1.5 xl:px-2'} ${
                      isActions
                        ? 'xl:sticky xl:right-0 xl:z-20 bg-slate-50 xl:shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.12)]'
                        : ''
                    }`}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody className={c146}>
          {isLoading ? (
            <tr>
              <td colSpan={columns.length} className="py-12 text-center text-slate-600 font-medium">
                <div role="status" aria-live="polite" className="inline-flex items-center justify-center gap-2 text-xs font-medium text-slate-600">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-700 shrink-0" aria-hidden="true" />
                  <span>Cargando comprobantes fiscales de la Bóveda Digital...</span>
                </div>
              </td>
            </tr>
          ) : (
            <>
              {paddingTop > 0 && (
                <tr aria-hidden="true"><td data-spacer="true" style={{ height: `${paddingTop}px` }} colSpan={columns.length} /></tr>
              )}
              {virtualRows.map((virtualRow) => {
                const row = props.vaultWindow
                  ? estado.rowsById.get(props.vaultWindow.ids[virtualRow.index] ?? '')
                  : rows[virtualRow.index];
                if (!row) return (
                  <tr key={virtualRow.index} aria-busy="true">
                    <td style={{ height: 72 }} colSpan={columns.length}>Cargando comprobante…</td>
                  </tr>
                );
                const doc = row.original;
                const isSelected = props.selectedCfdiIds.has(doc.id);
                const isCancelled = doc.statusSat === 'CANCELADO';
                const stickyBg = isSelected ? 'bg-blue-50' : isCancelled ? 'bg-slate-50' : 'bg-white';
                const folioLabel = formatSerieFolio(doc.serie, doc.folio);
                const terceroLabel = doc.direction === 'EMITIDO' ? doc.receptorNombre : doc.emisorNombre;
                return (
                  <tr
                    key={doc.id}
                    ref={rowVirtualizer.measureElement}
                    data-index={virtualRow.index}
                    tabIndex={0}
                    aria-selected={isSelected}
                    aria-label={`CFDI ${folioLabel}, ${terceroLabel}, ${doc.statusSat}, ${isSelected ? 'seleccionado' : 'sin seleccionar'}. Espacio para seleccionar, Enter para ver XML`}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === ' ') { e.preventDefault(); props.toggleSelectOne(doc.id, e.shiftKey); }
                      else if (e.key === 'Enter') { e.preventDefault(); props.onOpenXmlViewer(doc); }
                    }}
                    className={`transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-700 ${
                      isSelected ? 'bg-blue-50/70 hover:bg-blue-50' : isCancelled ? 'bg-slate-50 text-slate-600 hover:bg-slate-100/80' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    {row.getAllCells().map((cell) => {
                      const isActions = cell.column.id === 'actions';
                      const isSelect = cell.column.id === 'select';
                      return (
                        <td
                          key={cell.id}
                          className={`py-2 ${isSelect ? 'px-1' : 'px-1.5 xl:px-2'} ${isActions ? `xl:sticky xl:right-0 xl:z-10 ${stickyBg} xl:shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.12)]` : ''}`}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              {paddingBottom > 0 && (
                <tr aria-hidden="true"><td data-spacer="true" style={{ height: `${paddingBottom}px` }} colSpan={columns.length} /></tr>
              )}
            </>
          )}
        </tbody>
        {count > 0 && (
          <tfoot className="sticky bottom-0 z-20 bg-slate-100 [&_td]:bg-slate-100">
            <tr className="border-t-2 border-slate-300 font-mono text-xs font-bold text-slate-900 shadow-xs">
              <td
                colSpan={4}
                className="py-2.5 px-1.5 xl:px-2 font-sans text-right uppercase tracking-wider text-slate-700"
              >
                <div>Totales Visibles ({count} CFDIs):</div>
                <span className="block text-[11px] font-normal normal-case tracking-normal text-slate-600">
                  Vigente convertido a MXN (resta Notas de Crédito E; excluye Cancelados, Tipo P y T)
                </span>
              </td>
              <td className="py-2.5 px-1.5 xl:px-2 text-right whitespace-nowrap tabular-nums">
                {formatCurrency(filteredTotals.subtotal)}
              </td>
              <td className="py-2.5 px-1.5 xl:px-2 text-right whitespace-nowrap tabular-nums">
                {formatCurrency(filteredTotals.iva)}
              </td>
              <td
                className={`py-2.5 px-1.5 xl:px-2 text-right whitespace-nowrap tabular-nums ${
                  filteredTotals.retenciones > 0 ? 'text-red-700' : 'text-slate-600'
                }`}
              >
                {filteredTotals.retenciones > 0
                  ? `-${formatCurrency(filteredTotals.retenciones)}`
                  : formatCurrency(0)}
              </td>
              <td className="py-2.5 px-1.5 xl:px-2 text-right text-blue-900 font-extrabold text-sm whitespace-nowrap tabular-nums">
                {formatCurrency(filteredTotals.total)}
              </td>
              <td />
              <td className="xl:sticky xl:right-0 xl:z-20 bg-slate-100 xl:shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.12)]" />
            </tr>
          </tfoot>
        )}
      </TableShell>
    </div>
  );
}
