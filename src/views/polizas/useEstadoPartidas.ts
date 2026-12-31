import { useState, useCallback } from 'react';
import { blankDraftMovement } from './polizaDirtyCheck';
import { useToast } from '../../context/ToastContext';
import { fromCents, resolveFiscalAccount, sumCents } from '../../shared/accounting-engine';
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

  const totalCargosCents = sumCents(movements.map((m) => m.cargo));
  const totalAbonosCents = sumCents(movements.map((m) => m.abono));
  const totalCargos = fromCents(totalCargosCents);
  const totalAbonos = fromCents(totalAbonosCents);
  const diffCents = totalCargosCents - totalAbonosCents;
  const difference = fromCents(diffCents);
  const isBalanced = totalCargosCents === totalAbonosCents && totalCargosCents > 0;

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
    totalCargos, totalAbonos, diffCents, difference, isBalanced, tryResolveAccount
  };
}
