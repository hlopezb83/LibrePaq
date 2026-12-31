import React from 'react';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import type { PolizaCardControls } from './PolizaCardActions';
import type { BusinessSegment } from '../../shared/types';
import { collectPolizaUniqueUuids } from './filterPolizas';
import { FichaPolizaContenido } from './FichaPolizaContenido';

export interface PolizaCardItemProps extends PolizaCardControls {
  isExpanded: boolean;
  compactMode: boolean;
  isExactMatch: boolean;
  showPeriodPrefix?: boolean;
  isReadOnlyClient?: boolean;
  onToggleExpand: (id: string) => void;
  onOpenLedger: (accountId: string) => void;
  businessSegments?: BusinessSegment[];
}

export function useFichaPoliza({
  pol,
  isExpanded,
  compactMode,
  isExactMatch,
  isPeriodLocked,
  isCurrentPeriodLocked,
  currentPeriod,
  showPeriodPrefix = false,
  isReadOnlyClient = false,
  effectiveCompanyRole = null,
  isDeleting = false,
  isReversing = false,
  isUpdatingReview = false,
  copiedPolizaId,
  confirmDeleteId,
  confirmReverseId = null,
  onToggleExpand,
  onCopyPoliza,
  onPrintPoliza,
  onDuplicate,
  onReverse,
  onConfirmReverse,
  onCancelReverse,
  onRequestReverse,
  onEdit,
  onConfirmDelete,
  onCancelDelete,
  onRequestDelete,
  onTransitionReviewStatus,
  onOpenLedger,
  businessSegments = []
}: PolizaCardItemProps) {
  const { copiedKey: copiedUuid, copy } = useCopyToClipboard<string>(2000);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const periodTag = pol.periodo === 13 ? 'P13' : `P${String(pol.periodo).padStart(2, '0')}`;
  const folioLabel = showPeriodPrefix ? `${periodTag} · ${pol.tipo} #${pol.folio}` : `${pol.tipo} #${pol.folio}`;
  const allUuids = collectPolizaUniqueUuids(pol);
  const discrepancyAmount = Math.abs(pol.totalCargos - pol.totalAbonos);
  const tipoTone =
    pol.tipo === 'INGRESO'
      ? 'emerald'
      : pol.tipo === 'EGRESO'
      ? 'amber'
      : pol.tipo === 'ORDEN'
      ? 'purple'
      : 'blue';
  const tipoChipClasses =
    tipoTone === 'emerald'
      ? 'bg-emerald-50! text-emerald-800! border-emerald-200! hover:bg-emerald-100!'
      : tipoTone === 'amber'
      ? 'bg-amber-50! text-amber-800! border-amber-200! hover:bg-amber-100!'
      : tipoTone === 'purple'
      ? 'bg-purple-50! text-purple-800! border-purple-200! hover:bg-purple-100!'
      : 'bg-blue-50! text-blue-800! border-blue-200! hover:bg-blue-100!';

  return {
    pol, isExpanded, compactMode, isExactMatch, isPeriodLocked, isCurrentPeriodLocked,
    currentPeriod, isReadOnlyClient, effectiveCompanyRole, isDeleting, isReversing,
    isUpdatingReview, copiedPolizaId, confirmDeleteId, confirmReverseId, onToggleExpand,
    onCopyPoliza, onPrintPoliza, onDuplicate, onReverse, onConfirmReverse, onCancelReverse,
    onRequestReverse, onEdit, onConfirmDelete, onCancelDelete, onRequestDelete,
    onTransitionReviewStatus, onOpenLedger, businessSegments, copiedUuid, copy,
    isWriteBlocked, folioLabel, allUuids, discrepancyAmount, tipoChipClasses
  };
}

export const PolizaCardItem = React.memo(function PolizaCardItem(props: PolizaCardItemProps) {
  const estado = useFichaPoliza(props);
  return <FichaPolizaContenido {...estado} />;
});
