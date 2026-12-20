import { useMutation } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { bankN1Client } from '../../lib/bank-n1-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { wrapMutationWithLock } from '../../hooks/useSubmitLock';
import type { BankCounterLineInput } from '../../shared/engine/bank-poliza-plan.engine';
import { useSeleccionConciliacion } from './useSeleccionConciliacion';
import { useExportarConciliacion } from './useExportarConciliacion';

const RECON_INVALIDATION_SCOPES = [
  'bank-reconciliation',
  'dashboard',
  'fiscal-workpaper',
  'diot',
  'auxiliares-diario',
  'annual-tax',
  'sat-xml'
] as const;

export function useConciliacionTabActions(params: Parameters<typeof useSeleccionConciliacion>[0]) {
  const datos = useSeleccionConciliacion(params);
  const {
    companyId, effectiveBankId, year, period, isWriteLocked, queryClient, toast, matchLock,
    deleteLock, polizaLock, n1Lock, selectedLineIds, setSelectedLineIds, selectedBookMovIds,
    setSelectedBookMovIds, polizaModalLine, setPolizaModalLine, n1Proposals, setN1Proposals,
    isSearchingN1, setIsSearchingN1, isApplyingN1, setIsApplyingN1, isExportingExcel,
    selectedLineId, setSelectedLineId, toggleLineId, clearLineIds, toggleBookMovId,
    clearBookMovIds, contextKeyRef, proposeReqIdRef, applyReqIdRef, bankBalanceDraft,
    bankStatementBalance, hasCapturedBankBalance, closureSaveStatus, handleBankBalanceChange
  } = datos;
  const {
    handleExportExcel, handlePrintPdf
  } = useExportarConciliacion(datos);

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
      if (!movementIds[0]) {
        throw new Error('El emparejamiento manual no está disponible.');
      }
      return apiClient.manualMatchBankLine(singleLineId, movementIds[0]);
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
      return apiClient.deleteBankStatementLine(lineId);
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
      return apiClient.createPolizaFromBankLine(lineId, options);
    },
    onSuccess: () => {
      setPolizaModalLine(null);
      invalidateAccountingQueries(
        queryClient,
        [...RECON_INVALIDATION_SCOPES, 'polizas', 'accounts', 'account-ledger', 'reports'],
        companyId
      );
      toast.success(
        'Póliza contable generada',
        'Registrada con la contracuenta elegida y partida conciliada.'
      );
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

  return {
    selectedLineId, setSelectedLineId, selectedLineIds, toggleLineId, clearLineIds,
    selectedBookMovIds, toggleBookMovId, clearBookMovIds,
    polizaModalLine, setPolizaModalLine, n1Proposals, setN1Proposals,
    isSearchingN1, isApplyingN1, isExportingExcel, bankStatementBalance, bankBalanceDraft, hasCapturedBankBalance, closureSaveStatus, handleBankBalanceChange,
    manualMatchMutation: wrapMutationWithLock(manualMatchMutation, matchLock),
    deleteBankLineMutation: wrapMutationWithLock(deleteBankLineMutation, deleteLock),
    customCreatePolizaMutation: wrapMutationWithLock(customCreatePolizaMutation, polizaLock),
    handleProposeN1, handleApplyN1, handleExportExcel, handlePrintPdf
  };
}
