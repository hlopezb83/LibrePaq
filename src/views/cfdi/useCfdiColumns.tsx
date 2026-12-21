import { useMemo, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, ArrowUpDown, CheckCircle2, ExternalLink } from 'lucide-react';
import { StatusBadge } from '../../components/ui';
import type { CfdiDocument } from '../../shared/types';
import { CfdiActionsCell } from './CfdiActionsCell';
import { CfdiTerceroCell, CfdiTipoCell } from './CfdiTableCells';
import { type CfdiSortDir, type CfdiSortField } from '../../lib/services/cfdi-display.helpers';
import { columnHelper } from './cfdiColumnasBase';
export { cfdiTableFeatures } from './cfdiColumnasBase';
import { columnasSeleccionCfdi } from './columnasSeleccionCfdi';
import { columnasImportesCfdi } from './columnasImportesCfdi';

export type { CfdiSortField };

export interface UseCfdiColumnsProps {
  selectionCount?: number;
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
  filteredCfdis, selectionCount,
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
        ...columnasSeleccionCfdi({
          filteredCfdis, selectionCount, selectedCfdiIds, toggleSelectOne, toggleSelectAll, onPreviewInvoice,
          onToggleSort, shiftKeyRef, renderSortIcon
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
        ...columnasImportesCfdi({
          onToggleSort, renderSortIcon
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
      verifyingCfdiId, navigate, selectedCfdiIds, filteredCfdis, selectionCount, isPeriodLocked,
      isReadOnlyClient, handleCopyUuid, onConfirmDelete, onOpenContabilizarModal,
      onOpenXmlViewer, onPreviewInvoice, onVerifySat, setConfirmDeleteCfdiId,
      toggleSelectAll, toggleSelectOne, sortField, sortDir, onToggleSort
    ]
  );
}
