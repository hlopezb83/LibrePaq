import { useState, useCallback } from 'react';
import { blankDraftMovement } from './polizaDirtyCheck';
import { useToast } from '../../context/ToastContext';
import { movementBalance } from '../../shared/poliza-movements';
import { fromCents, resolveFiscalAccount } from '../../shared/accounting-engine';
import type { Account, PolizaType } from '../../shared/types';
import type { DraftMovement } from './PolizaEditorModal';
import { isBankAccount } from '../../shared/bank-registry';
import { bankChoiceRequired } from '../../shared/engine/add-posting-bank-choice';

export function useEstadoPartidas(
  accounts: Account[],
  predictedNextFolio: number,
  setTipo: (t: PolizaType) => void,
  setConcepto: (c: string) => void
) {
  const toast = useToast();
  const [movements, setMovements] = useState<DraftMovement[]>(() => [
    blankDraftMovement('init-0'), blankDraftMovement('init-1')
  ]);

  const { diffCents, totals } = movementBalance(movements);
  const difference = fromCents(diffCents);

  const tryResolveAccount = useCallback(
    (roleKey: Parameters<typeof resolveFiscalAccount>[1]): Account | null => {
      try {
        const suggested = resolveFiscalAccount(accounts, roleKey);
        return bankChoiceRequired(accounts) && isBankAccount(suggested) ? null : suggested;
      } catch {
        return null;
      }
    },
    [accounts]
  );

  return {
    accounts, predictedNextFolio, setTipo, setConcepto, toast, movements, setMovements,
    totalCargos: totals.totalCargo, totalAbonos: totals.totalAbono,
    diffCents, difference, isBalanced: totals.isBalanced, tryResolveAccount
  };
}
