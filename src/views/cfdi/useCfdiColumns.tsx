import { useMemo, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { createColumnHelper, tableFeatures } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, CheckCircle2, ExternalLink, FileText } from 'lucide-react';
import { StatusBadge } from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import type { CfdiDocument } from '../../shared/types';
import { CfdiActionsCell } from './CfdiActionsCell';
import { CfdiTerceroCell, CfdiTipoCell } from './CfdiTableCells';
import { formatSerieFolio, type CfdiSortDir, type CfdiSortField } from '../../lib/services/cfdi-display.helpers';

export const cfdiTableFeatures = tableFeatures({});
const columnHelper = createColumnHelper<typeof cfdiTableFeatures, CfdiDocument>();

export type { CfdiSortField, CfdiSortDir };

export interface UseCfdiColumnsProps {
  filteredCfdis: CfdiDocument[];
  selectedCfdiIds: Set<string>;
  toggleSelectAll: () => void;
  toggleSelectOne: (id: string, shiftKey?: boolean) => void;
  copiedUuid: string | null;
  handleCopyUuid: (uuid: string) => void;
  onPreviewInvoice: (cfdi: CfdiDocument) => void;
  onOpenContabilizarModal: (cfdi: CfdiDocument) => void;
  onOpenXmlViewer: (cfdi: CfdiDocument) => void;
  onVerifySat: (id: string) => void;
  isVerifySatPending: boolean;
  verifyingCfdiId?: string | null;
  confirmDeleteCfdiId: string | null;
  setConfirmDeleteCfdiId: (id: string | null) => void;
  onConfirmDelete: (id: string) => void;
  isDeletePending: boolean;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  sortField?: CfdiSortField | null;
  sortDir?: CfdiSortDir;
  onToggleSort?: (field: CfdiSortField) => void;
}

export function useCfdiColumns({
  filteredCfdis,
  selectedCfdiIds,
  toggleSelectAll,
  toggleSelectOne,
  copiedUuid,
  handleCopyUuid,
  onPreviewInvoice,
  onOpenContabilizarModal,
  onOpenXmlViewer,
  onVerifySat,
  isVerifySatPending,
  verifyingCfdiId = null,
  confirmDeleteCfdiId,
  setConfirmDeleteCfdiId,
  onConfirmDelete,
  isDeletePending,
  isPeriodLocked,
  isReadOnlyClient = false,
  sortField = null,
  sortDir = 'desc',
  onToggleSort
}: UseCfdiColumnsProps) {
  const navigate = useNavigate();
  const shiftKeyRef = useRef(false);

  const renderSortIcon = (field: CfdiSortField) => {
    if (sortField !== field) return <ArrowUpDown className="w-3 h-3 text-slate-500" aria-hidden="true" />;
    return sortDir === 'asc'
      ? <ArrowUp className="w-3 h-3 text-blue-700" aria-hidden="true" />
      : <ArrowDown className="w-3 h-3 text-blue-700" aria-hidden="true" />;
  };

  return useMemo(
    () =>
      columnHelper.columns([
        columnHelper.display({
        id: 'select',
        header: () => {
          const allSelected =
            filteredCfdis.length > 0 &&
            filteredCfdis.every((c) => selectedCfdiIds.has(c.id));
          const someSelected = filteredCfdis.some((c) => selectedCfdiIds.has(c.id));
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
                  aria-label="Seleccionar todos los comprobantes visibles"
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
                  <div className="text-[10px] font-mono text-blue-700 pl-4.5 whitespace-nowrap">
                    Pago: {formatShortDate(row.fechaPago)}
                  </div>
                )}
            </div>
          );
        }
      }),
      columnHelper.accessor('direction', {
        header: 'Tipo',
        cell: (info) => <CfdiTipoCell row={info.row.original} />
      }),
      columnHelper.display({
        id: 'tercero',
        header: 'Tercero / Concepto',
        cell: (info) => (
          <CfdiTerceroCell
            row={info.row.original}
            copiedUuid={copiedUuid}
            handleCopyUuid={handleCopyUuid}
          />
        )
      }),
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
      columnHelper.accessor('polizaId', {
        header: 'Estado',
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="flex flex-wrap items-center gap-1">
              {row.statusSat === 'CANCELADO' && (
                <StatusBadge tone="red">Cancelado SAT</StatusBadge>
              )}
              {row.statusSat !== 'CANCELADO' && /en proceso/i.test(row.estatusCancelacion ?? '') && (
                <StatusBadge tone="amber">Cancelación en proceso</StatusBadge>
              )}
              {row.polizaId ? (
                <button
                  type="button"
                  onClick={() =>
                    navigate({
                      to: '/polizas',
                      search: { search: row.polizaFolio || row.uuid.slice(0, 8) }
                    })
                  }
                  title="Ir a Pólizas Contables para consultar el asiento"
                  className="inline-flex rounded-full cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                >
                  <StatusBadge
                    tone="emerald"
                    icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
                  >
                    <span>{row.polizaFolio || 'Contabilizado'}</span>
                    <ExternalLink className="w-3 h-3 ml-0.5 opacity-75" aria-hidden="true" />
                  </StatusBadge>
                </button>
              ) : (
                <StatusBadge tone="amber">Sin Póliza</StatusBadge>
              )}
            </div>
          );
        }
      }),
      columnHelper.display({
        id: 'actions',
        header: () => <div className="text-right whitespace-nowrap pr-1">Acciones</div>,
        cell: (info) => (
          <CfdiActionsCell
            row={info.row.original}
            confirmDeleteCfdiId={confirmDeleteCfdiId}
            setConfirmDeleteCfdiId={setConfirmDeleteCfdiId}
            onConfirmDelete={onConfirmDelete}
            isDeletePending={isDeletePending}
            isPeriodLocked={isPeriodLocked}
            isReadOnlyClient={isReadOnlyClient}
            onOpenContabilizarModal={onOpenContabilizarModal}
            onVerifySat={onVerifySat}
            isVerifySatPending={isVerifySatPending}
            isVerifyingThisRow={verifyingCfdiId === info.row.original.id}
            onPreviewInvoice={onPreviewInvoice}
            onOpenXmlViewer={onOpenXmlViewer}
          />
        )
      })
    ]),
    [
      copiedUuid, confirmDeleteCfdiId, isDeletePending, isVerifySatPending,
      verifyingCfdiId, navigate, selectedCfdiIds, filteredCfdis, isPeriodLocked,
      isReadOnlyClient, handleCopyUuid, onConfirmDelete, onOpenContabilizarModal,
      onOpenXmlViewer, onPreviewInvoice, onVerifySat, setConfirmDeleteCfdiId,
      toggleSelectAll, toggleSelectOne, sortField, sortDir, onToggleSort
    ]
  );
}
