import React, { useState } from 'react';
import type { Account, BusinessSegment, CfdiDocument } from '../../shared/types';
import type { DraftMovement } from './poliza-editor.types';
import { RenglonMovimiento } from './RenglonMovimiento';
import { isBankAccount } from '../../shared/bank-registry';

export interface PolizaMovementRowProps {
  isPeriodLocked?: boolean;
  idx: number;
  mov: DraftMovement;
  movementsCount: number;
  accounts?: Account[];
  accountsById?: Map<string, Account>;
  affectableAccounts: Account[];
  businessSegments?: BusinessSegment[];
  cfdiUuids?: string[];
  cfdisByUuid?: Map<string, CfdiDocument>;
  concepto: string;
  difference: number;
  accountRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  referenciaRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  conceptoRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  cargoRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  abonoRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  setMovements: React.Dispatch<React.SetStateAction<DraftMovement[]>>;
  applyBalanceToRow: (idx: number, type: 'cargo' | 'abono') => void;
  addIva16Line: (idx: number) => void;
  onRowFocus: (idx: number) => void;
  onDeleteRow: (idx: number) => void;
  autoBalanceDifference: () => void;
  onLastRowSubmitFocus: () => void;
}

export function useRenglonMovimiento({
  isPeriodLocked = false,
  idx,
  mov,
  movementsCount,
  accounts,
  accountsById,
  affectableAccounts,
  businessSegments = [],
  cfdiUuids = [],
  cfdisByUuid,
  concepto,
  difference,
  accountRefs,
  referenciaRefs,
  conceptoRefs,
  cargoRefs,
  abonoRefs,
  setMovements,
  applyBalanceToRow,
  addIva16Line,
  onRowFocus,
  onDeleteRow,
  autoBalanceDifference,
  onLastRowSubmitFocus
}: PolizaMovementRowProps) {
  const [showBankFields, setShowBankFields] = useState(false);
  const isLastRow = idx === movementsCount - 1;
  const currentAcc = accountsById
    ? accountsById.get(mov.accountId)
    : accounts?.find((a) => a.id === mov.accountId);
  const isBank102 = Boolean(
    currentAcc && (isBankAccount(currentAcc) || currentAcc.code.startsWith('102') || currentAcc.satGroupCode?.startsWith('102'))
  );

  return {
    isPeriodLocked, idx, mov, movementsCount, affectableAccounts, businessSegments, cfdiUuids,
    cfdisByUuid, concepto, difference, accountRefs, referenciaRefs, conceptoRefs, cargoRefs,
    abonoRefs, setMovements, applyBalanceToRow, addIva16Line, onRowFocus, onDeleteRow,
    autoBalanceDifference, onLastRowSubmitFocus, showBankFields, setShowBankFields, isLastRow,
    currentAcc, isBank102
  };
}

export const PolizaMovementRow = React.memo(function PolizaMovementRow(props: PolizaMovementRowProps) {
  const estado = useRenglonMovimiento(props);
  return <RenglonMovimiento {...estado} />;
});
