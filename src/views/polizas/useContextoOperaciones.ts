import { type RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import type { AccountWithBalance, Poliza, PolizaType } from '../../shared/types';
import type { DraftMovement } from './PolizaEditorModal';
import type { PolizaPeriodScope } from './filterPolizas';

export interface UsePolizasMutationsParams {
  activeCompanyId: string;
  currentYear?: number;
  currentPeriod?: number;
  isPeriodLocked: boolean;
  isPeriod13Locked?: boolean;
  isReadOnlyClient?: boolean;
  periodScope?: PolizaPeriodScope;
  periodLocksMap?: Record<number, boolean>;
  polizas?: Poliza[];
  editingPolizaId: string | null;
  editingPolizaPeriodo?: number | null;
  tipo: PolizaType;
  fecha: string;
  concepto: string;
  cfdiUuid: string;
  cfdiUuids?: string[];
  movements: DraftMovement[];
  accounts: AccountWithBalance[];
  dialogRef?: RefObject<HTMLDialogElement | null>;
  onSaveSuccess?: () => void;
  onPedimentoSuccess?: () => void;
  setFormError: (err: string | null) => void;
  setConfirmDeleteId: (id: string | null) => void;
  setConfirmReverseId?: (id: string | null) => void;
}

export function useContextoOperaciones({
  activeCompanyId,
  currentYear,
  currentPeriod,
  isPeriodLocked,
  isPeriod13Locked = false,
  isReadOnlyClient = false,
  periodScope = 'CURRENT',
  periodLocksMap = {},
  polizas = [],
  editingPolizaId,
  editingPolizaPeriodo = null,
  tipo,
  fecha,
  concepto,
  cfdiUuid,
  cfdiUuids = [],
  movements,
  accounts,
  dialogRef,
  onSaveSuccess,
  onPedimentoSuccess,
  setFormError,
  setConfirmDeleteId,
  setConfirmReverseId
}: UsePolizasMutationsParams) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const deletePolizaLock = useSubmitLock();
  const reversePolizaLock = useSubmitLock();
  const pedimentoLock = useSubmitLock();
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;

  return {
    activeCompanyId, currentYear, currentPeriod, isPeriodLocked, isPeriod13Locked,
    isReadOnlyClient, periodScope, periodLocksMap, polizas, editingPolizaId,
    editingPolizaPeriodo, tipo, fecha, concepto, cfdiUuid, cfdiUuids, movements, accounts,
    dialogRef, onSaveSuccess, onPedimentoSuccess, setFormError, setConfirmDeleteId,
    setConfirmReverseId, queryClient, toast, deletePolizaLock, reversePolizaLock,
    pedimentoLock, isWriteBlocked
  };
}
