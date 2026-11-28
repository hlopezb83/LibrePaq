import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { bankN1Client } from '../../lib/bank-n1-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import type { BankCounterLineInput } from '../../shared/engine/bank-and-closing.engine';
import type { BankReconciliationResponse, BankStatementLine, ReconciliationFormulaData } from '../../shared/types';
import type { BankN1MatchProposal } from '../../shared/types/bank-n1.types';
import { exportBankReconciliationXlsx, printBankReconciliationPdf } from './BankReconciliationExport';
import { useBankClosureBalance } from './useBankClosureBalance';

function withLockedAction<TData, TError, TVars, TContext>(
  mut: UseMutationResult<TData, TError, TVars, TContext>,
  lock: ReturnType<typeof useSubmitLock>
): UseMutationResult<TData, TError, TVars, TContext> {
  const mutate: UseMutationResult<TData, TError, TVars, TContext>['mutate'] = (...args) => {
    void lock.runLocked(() => mut.mutateAsync(...args).catch(() => undefined));
  };
  return { ...mut, mutate };
}

interface ExtendedBankApiClient {
  manualMatchBankLine?: (lineId: string, movementId: string) => Promise<unknown>;
  deleteBankStatementLine?: (lineId: string) => Promise<unknown>;
  createPolizaFromBankLine: (
    lineId: string,
    options?: { counterAccountCode?: string; desglosarIva?: boolean; counterLines?: ReadonlyArray<BankCounterLineInput> }
  ) => Promise<unknown>;
}

const RECON_INVALIDATION_SCOPES = [
  'bank-reconciliation',
  'dashboard',
  'fiscal-workpaper',
  'diot',
  'auxiliares-diario',
  'annual-tax',
  'sat-xml'
] as const;

export function useConciliacionTabActions(params: {
  companyId: string;
  companyName: string;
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

  const manualMatchMutation = useMutation({
    mutationFn: async ({ lineId, lineIds, movementIds }: { lineId?: string; lineIds?: string[]; movementIds: string[] }) => {
      if (isWriteLocked) throw new Error('Periodo bloqueado o modo solo lectura.');
      const resolvedLineIds = lineIds?.length ? lineIds : lineId ? [lineId] : selectedLineIds;
      if (resolvedLineIds.length === 0 || movementIds.length === 0) {
        throw new Error('Selecciona al menos una partida bancaria y un movimiento contable.');
      }
      if (resolvedLineIds.length >= 2) {
        const res = await bankN1Client.applyBankNmMatches(
          companyId,
          effectiveBankId,
          [{ bankLineIds: resolvedLineIds, movementIds }],
          year,
          period
        );
        if (res.appliedCount === 0) {
          throw new Error('No se pudo conciliar N:M: verifica signos e igualdad de importes (±$0.05).');
        }
        return res;
      }
      const singleLineId = resolvedLineIds[0]!;
      if (movementIds.length >= 2) {
        const res = await bankN1Client.applyBankN1Matches(
          companyId,
          effectiveBankId,
          [{ bankLineId: singleLineId, movementIds }],
          year,
          period
        );
        if (res.appliedCount === 0) {
          throw new Error('No se pudo conciliar N:1: verifica signos e igualdad de importes (±$0.05).');
        }
        return res;
      }
      const fn = (apiClient as unknown as ExtendedBankApiClient).manualMatchBankLine;
      if (typeof fn !== 'function' || !movementIds[0]) {
        throw new Error('El emparejamiento manual no está disponible.');
      }
      return fn(singleLineId, movementIds[0]);
    },
    onSuccess: (_data, vars) => {
      const lineCount = vars.lineIds?.length ?? (vars.lineId ? 1 : selectedLineIds.length);
      setSelectedLineIds([]);
      setSelectedBookMovIds([]);
      invalidateAccountingQueries(queryClient, RECON_INVALIDATION_SCOPES, companyId);
      toast.success(
        lineCount >= 2
          ? `Conciliación manual N:M aplicada (${lineCount} partidas bancarias con ${vars.movementIds.length} movimientos).`
          : vars.movementIds.length >= 2
            ? `Partida bancaria conciliada manualmente N:1 con ${vars.movementIds.length} movimientos contables.`
            : 'Partida bancaria y movimiento contable conciliados manualmente 1-a-1.'
      );
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo completar el cruce manual.'))
  });

  const deleteBankLineMutation = useMutation({
    mutationFn: (lineId: string) => {
      if (isWriteLocked) throw new Error('Periodo bloqueado o modo solo lectura.');
      const fn = (apiClient as unknown as ExtendedBankApiClient).deleteBankStatementLine;
      if (typeof fn !== 'function') {
        throw new Error('Eliminar líneas bancarias no está disponible.');
      }
      return fn(lineId);
    },
    onSuccess: () => {
      setSelectedLineIds([]);
      invalidateAccountingQueries(queryClient, RECON_INVALIDATION_SCOPES, companyId);
      toast.info('Línea bancaria eliminada del estado de cuenta.');
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo eliminar la línea bancaria.'))
  });

  const customCreatePolizaMutation = useMutation({
    mutationFn: ({
      lineId,
      options
    }: {
      lineId: string;
      options: { counterAccountCode: string; desglosarIva: boolean; counterLines?: ReadonlyArray<BankCounterLineInput> };
    }) => {
      if (isWriteLocked) throw new Error('Periodo bloqueado o modo solo lectura.');
      const client = apiClient as unknown as ExtendedBankApiClient;
      return client.createPolizaFromBankLine(lineId, options);
    },
    onSuccess: () => {
      setPolizaModalLine(null);
      invalidateAccountingQueries(
        queryClient,
        [...RECON_INVALIDATION_SCOPES, 'polizas', 'accounts', 'account-ledger', 'reports'],
        companyId
      );
      toast.success('¡Póliza contable generada con la contracuenta elegida y partida conciliada!');
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo generar la póliza contable.'))
  });

  const handleProposeN1 = async () => {
    if (!companyId || !effectiveBankId || isWriteLocked) return;
    const reqId = ++proposeReqIdRef.current;
    const reqContext = contextKeyRef.current;
    setIsSearchingN1(true);
    try {
      const res = await bankN1Client.proposeBankN1Matches(companyId, effectiveBankId, year, period);
      if (proposeReqIdRef.current !== reqId || contextKeyRef.current !== reqContext) return;
      if (res.proposals.length === 0) {
        setN1Proposals([]);
        toast.info('No se detectaron grupos de varias pólizas pendientes dentro de la tolerancia.');
      } else {
        setN1Proposals(res.proposals);
      }
    } catch (err: unknown) {
      if (proposeReqIdRef.current !== reqId || contextKeyRef.current !== reqContext) return;
      toast.error(toFriendlyErrorMessage(err, 'Error buscando coincidencias de varias pólizas.'));
    } finally {
      if (proposeReqIdRef.current === reqId && contextKeyRef.current === reqContext) setIsSearchingN1(false);
    }
  };

  const handleApplyN1 = () =>
    n1Lock.runLocked(async () => {
      if (!companyId || !effectiveBankId || n1Proposals.length === 0 || isWriteLocked) return;
      const reqId = ++applyReqIdRef.current;
      const reqContext = contextKeyRef.current;
      setIsApplyingN1(true);
      try {
        const res = await bankN1Client.applyBankN1Matches(companyId, effectiveBankId, n1Proposals, year, period);
        invalidateAccountingQueries(queryClient, RECON_INVALIDATION_SCOPES, companyId);
        if (applyReqIdRef.current !== reqId || contextKeyRef.current !== reqContext) return;
        setN1Proposals([]);
        toast.success(`Conciliación múltiple aplicada: ${res.appliedCount} partidas bancarias cruzadas.`);
      } catch (err: unknown) {
        if (applyReqIdRef.current !== reqId || contextKeyRef.current !== reqContext) return;
        toast.error(toFriendlyErrorMessage(err, 'Error aplicando conciliación múltiple.'));
      } finally {
        if (applyReqIdRef.current === reqId && contextKeyRef.current === reqContext) setIsApplyingN1(false);
      }
    });

  const handleExportExcel = async () => {
    if (!reconData || !reconFormula || isExportingExcel) return;
    if (!hasCapturedBankBalance) {
      toast.warning('Exportando con saldo bancario $0.00 porque aún no capturas el saldo final del estado de cuenta.');
    }
    setIsExportingExcel(true);
    try {
      await exportBankReconciliationXlsx({
        companyName, companyRfc, reconData, reconFormula, bankStatementFinalBalance: bankStatementBalance
      });
      toast.success('Cédula de Conciliación Bancaria exportada en Excel (.xlsx).');
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'Error al exportar la conciliación bancaria a Excel (.xlsx).'));
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handlePrintPdf = () => {
    if (!reconData || !reconFormula) return;
    if (!hasCapturedBankBalance) {
      toast.warning('Imprimiendo con saldo bancario $0.00 porque aún no capturas el saldo final del estado de cuenta.');
    }
    const ok = printBankReconciliationPdf({
      companyName, companyRfc, reconData, reconFormula, bankStatementFinalBalance: bankStatementBalance
    });
    if (!ok) toast.error('Permite las ventanas emergentes para imprimir o guardar el PDF.');
  };

  return {
    selectedLineId, setSelectedLineId, selectedLineIds, toggleLineId, clearLineIds,
    selectedBookMovIds, toggleBookMovId, clearBookMovIds,
    polizaModalLine, setPolizaModalLine, n1Proposals, setN1Proposals,
    isSearchingN1, isApplyingN1, isExportingExcel, bankStatementBalance, bankBalanceDraft, hasCapturedBankBalance, closureSaveStatus, handleBankBalanceChange,
    manualMatchMutation: withLockedAction(manualMatchMutation, matchLock),
    deleteBankLineMutation: withLockedAction(deleteBankLineMutation, deleteLock),
    customCreatePolizaMutation: withLockedAction(customCreatePolizaMutation, polizaLock),
    handleProposeN1, handleApplyN1, handleExportExcel, handlePrintPdf
  };
}
