import type { Poliza, PolizaReviewStatus } from '../../shared/types';
import { AccionesPoliza } from './AccionesPoliza';

export interface PolizaCardControls {
  pol: Poliza;
  effectiveCompanyRole?: string | null;
  isPeriodLocked: boolean;
  isCurrentPeriodLocked?: boolean;
  currentPeriod?: number;
  isDeleting?: boolean;
  isReversing?: boolean;
  isUpdatingReview?: boolean;
  copiedPolizaId: string | null;
  confirmDeleteId: string | null;
  confirmReverseId?: string | null;
  onCopyPoliza: (pol: Poliza) => void;
  onPrintPoliza?: (pol: Poliza) => void;
  onDuplicate: (pol: Poliza) => void;
  onReverse?: (pol: Poliza) => void;
  onConfirmReverse?: (pol: Poliza) => void;
  onCancelReverse?: () => void;
  onRequestReverse?: (id: string) => void;
  onEdit: (pol: Poliza) => void;
  onConfirmDelete: (id: string) => void;
  onCancelDelete: () => void;
  onRequestDelete: (id: string) => void;
  onTransitionReviewStatus?: (pol: Poliza, reviewStatus: PolizaReviewStatus) => void;
}

interface PolizaCardActionsProps extends PolizaCardControls {
  grouped?: boolean;
  isWriteBlocked: boolean;
  isReadOnlyClient: boolean;
}

export function prepararAccionesPoliza({
  grouped,
  pol,
  isWriteBlocked,
  isReadOnlyClient,
  effectiveCompanyRole = null,
  isPeriodLocked,
  isCurrentPeriodLocked,
  currentPeriod,
  isDeleting = false,
  isReversing = false,
  isUpdatingReview = false,
  copiedPolizaId,
  confirmDeleteId,
  confirmReverseId = null,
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
  onTransitionReviewStatus
}: PolizaCardActionsProps) {
  const canReverse = Boolean(onConfirmReverse || onReverse);
  const reverseTargetPeriod = String(currentPeriod ?? pol.periodo).padStart(2, '0');
  const isReversePeriodLocked = isCurrentPeriodLocked ?? isPeriodLocked;
  const reviewStatus: PolizaReviewStatus = pol.reviewStatus ?? 'APROBADA';
  const isAuxiliar = (effectiveCompanyRole || '').toUpperCase() === 'AUXILIAR';
  const canApproveOrReturn = !isReadOnlyClient && !isAuxiliar;
  const isApprovalLockedForActor = isAuxiliar && reviewStatus === 'APROBADA';
  const integrated = String(pol.origin) === 'LIBRECARGA' || pol.systemJobKey?.startsWith('LIBRECARGA:');
  const isEditDeleteBlocked = integrated || isWriteBlocked || isApprovalLockedForActor;
  const isReverseBlocked = integrated || isReversePeriodLocked || isReadOnlyClient || isApprovalLockedForActor;

  return {
    pol, isWriteBlocked, isReadOnlyClient, isPeriodLocked, isDeleting, isReversing,
    isUpdatingReview, copiedPolizaId, confirmDeleteId, confirmReverseId, onCopyPoliza,
    onPrintPoliza, onDuplicate, onReverse, onConfirmReverse, onCancelReverse,
    onRequestReverse, onEdit, onConfirmDelete, onCancelDelete, onRequestDelete,
    onTransitionReviewStatus, canReverse, reverseTargetPeriod, isReversePeriodLocked,
    reviewStatus, isAuxiliar, canApproveOrReturn, isApprovalLockedForActor, integrated,
    isEditDeleteBlocked, isReverseBlocked, grouped
  };
}

export function PolizaCardActions(props: PolizaCardActionsProps) {
  const estado = prepararAccionesPoliza(props);
  return <AccionesPoliza {...estado} />;
}
