import { useMemo, useRef } from 'react';
import { EnlacePolizaCfdi } from './EnlacePolizaCfdi';
import { RepSustituto } from './RepSustituto';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { StatusBadge } from '../../components/ui';
import type { CfdiDocument } from '../../shared/types';
import { CfdiActionsCell } from './CfdiActionsCell';
import { CfdiTerceroCell, CfdiTipoCell } from './CfdiTableCells';
import { type CfdiSortDir, type CfdiSortField } from '../../lib/services/cfdi-display.helpers';
import { columnHelper } from './cfdiColumnasBase';
import { c166 } from '../../components/ui/cls';
export { cfdiTableFeatures } from './cfdiColumnasBase';
import { columnasSeleccionCfdi } from './columnasSeleccionCfdi';
import { columnasImportesCfdi } from './columnasImportesCfdi';
import type { VerMesPago } from './useConsultaMesPago';

export type { CfdiSortField };

export interface UseCfdiColumnsProps {
  verMesPago?: VerMesPago;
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
  filteredCfdis, selectionCount, verMesPago,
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
  const shiftKeyRef = useRef(false);

  const renderSortIcon = (field: CfdiSortField) => {
    if (sortField !== field) return <ArrowUpDown className="w-3 h-3 text-slate-500" aria-hidden="true" />;
    return sortDir === 'asc'
      ? <ArrowUp className={c166} aria-hidden="true" />
      : <ArrowDown className={c166} aria-hidden="true" />;
  };

  return useMemo(
    () =>
      columnHelper.columns([
        ...columnasSeleccionCfdi({
          filteredCfdis, selectionCount, selectedCfdiIds, toggleSelectOne, toggleSelectAll, onPreviewInvoice,
          onToggleSort, shiftKeyRef, renderSortIcon, verMesPago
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
              {row.repSustituto && <RepSustituto row={row} />}
              {row.polizaId ? (
                <EnlacePolizaCfdi key={row.companyId + ':' + row.polizaId} row={row} />
              ) : !row.repSustituto && (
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
      verifyingCfdiId, selectedCfdiIds, filteredCfdis, selectionCount, isPeriodLocked,
      isReadOnlyClient, handleCopyUuid, onConfirmDelete, onOpenContabilizarModal,
      onOpenXmlViewer, onPreviewInvoice, onVerifySat, setConfirmDeleteCfdiId,
      toggleSelectAll, toggleSelectOne, sortField, sortDir, onToggleSort, verMesPago
    ]
  );
}
