import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import type { BankReconciliationResponse, BankStatementLine, ReconciliationFormulaData } from '../../shared/types';
import type { BankN1MatchProposal } from '../../shared/types/bank-n1.types';
import { useBankClosureBalance } from './useBankClosureBalance';

export function useSeleccionConciliacion(params: {
  companyId: string;
  companyName: string;
  individualOnly?: boolean;
  refreshing?: boolean;
  companyRfc: string;
  effectiveBankId: string;
  year?: number;
  period?: number;
  isWriteLocked: boolean;
  reconData: BankReconciliationResponse | null | undefined;
  reconFormula: ReconciliationFormulaData | null;
}) {
  const {
    companyId, companyName, companyRfc, effectiveBankId, year, period,
    isWriteLocked, reconData, reconFormula
  } = params;
  const queryClient = useQueryClient();
  const toast = useToast();
  const matchLock = useSubmitLock();
  const deleteLock = useSubmitLock();
  const polizaLock = useSubmitLock();
  const n1Lock = useSubmitLock();

  const [selectedLineIds, setSelectedLineIds] = useState<string[]>([]);
  const [selectedBookMovIds, setSelectedBookMovIds] = useState<string[]>([]);
  const [polizaModalLine, setPolizaModalLine] = useState<BankStatementLine | null>(null);
  const [n1Proposals, setN1Proposals] = useState<BankN1MatchProposal[]>([]);
  const [isSearchingN1, setIsSearchingN1] = useState(false);
  const [isApplyingN1, setIsApplyingN1] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  const selectedLineId = selectedLineIds[0] ?? null;
  const setSelectedLineId = (next: SetStateAction<string | null>) => {
    setSelectedLineIds((prev) => {
      const prevSingle = prev[0] ?? null;
      const resolved = typeof next === 'function' ? next(prevSingle) : next;
      return resolved ? [resolved] : [];
    });
  };
  const toggleLineId = useCallback((lineId: string) => {
    setSelectedLineIds((prev) =>
      prev.includes(lineId) ? prev.filter((id) => id !== lineId) : [...prev, lineId]
    );
  }, []);
  const clearLineIds = useCallback(() => setSelectedLineIds([]), []);

  const toggleBookMovId = useCallback((movementId: string) => {
    setSelectedBookMovIds((prev) =>
      prev.includes(movementId) ? prev.filter((id) => id !== movementId) : [...prev, movementId]
    );
  }, []);
  const clearBookMovIds = useCallback(() => setSelectedBookMovIds([]), []);

  const contextKey = `${companyId}::${effectiveBankId}::${year ?? ''}::${period ?? ''}`;
  const contextKeyRef = useRef(contextKey);
  contextKeyRef.current = contextKey;
  const proposeReqIdRef = useRef(0);
  const applyReqIdRef = useRef(0);

  useEffect(() => {
    proposeReqIdRef.current += 1;
    applyReqIdRef.current += 1;
    setN1Proposals([]);
    setSelectedLineIds([]);
    setSelectedBookMovIds([]);
    setPolizaModalLine(null);
    setIsSearchingN1(false);
    setIsApplyingN1(false);
  }, [companyId, effectiveBankId, year, period]);

  // Una edición puede conservar el identificador pero cambiar la cantidad o la cuenta.
  const previous = useRef(reconData);
  useEffect(() => {
    const old = previous.current;
    previous.current = reconData;
    if (!old || !reconData || old === reconData || old.account.id !== reconData.account.id) return;
    const changed = selectedLineIds.some(id =>
      JSON.stringify(old.statementLines.find(l => l.id === id)) !== JSON.stringify(reconData.statementLines.find(l => l.id === id))) ||
      selectedBookMovIds.some(id =>
        JSON.stringify(old.bookMovements.find(m => m.movementId === id)) !== JSON.stringify(reconData.bookMovements.find(m => m.movementId === id)));
    setN1Proposals([]);
    if (changed && !matchLock.isLocked()) {
      clearLineIds();
      clearBookMovIds();
      toast.info('Cambió la selección', 'Revisa los importes actualizados y selecciona de nuevo las partidas.');
    }
  }, [reconData, selectedLineIds, selectedBookMovIds, clearLineIds, clearBookMovIds, matchLock, toast]);

  const {
    bankBalanceDraft,
    bankStatementBalance,
    hasCapturedBankBalance,
    closureSaveStatus,
    handleBankBalanceChange
  } = useBankClosureBalance({
    companyId,
    effectiveBankId,
    year,
    period,
    isWriteLocked,
    reconData
  });

  return {
    companyId, companyName, companyRfc, effectiveBankId, year, period, isWriteLocked,
    reconData, reconFormula, queryClient, toast, matchLock, deleteLock, polizaLock, n1Lock,
    selectedLineIds, setSelectedLineIds, selectedBookMovIds, setSelectedBookMovIds,
    polizaModalLine, setPolizaModalLine, n1Proposals, setN1Proposals, isSearchingN1,
    setIsSearchingN1, isApplyingN1, setIsApplyingN1, isExportingExcel, setIsExportingExcel,
    selectedLineId, setSelectedLineId, toggleLineId, clearLineIds, toggleBookMovId,
    clearBookMovIds, contextKeyRef, proposeReqIdRef, applyReqIdRef, bankBalanceDraft,
    bankStatementBalance, hasCapturedBankBalance, closureSaveStatus, handleBankBalanceChange
  };
}
