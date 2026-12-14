import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { queryKeys } from '../../lib/query-keys';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { analyzeAsambleaTraspaso } from '../../shared/engine/asamblea-traspaso.engine';
import type { AccountWithBalance } from '../../shared/types';
import { FormularioAsamblea } from './FormularioAsamblea';

interface AsambleaTraspasoModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  currentYear: number;
  currentPeriod: number;
  isPeriodLocked: boolean;
  isReadOnlyClient: boolean;
  accounts: AccountWithBalance[];
}

export function useTraspasoAsamblea({
  isOpen,
  onClose,
  companyId,
  currentYear,
  currentPeriod,
  isPeriodLocked,
  isReadOnlyClient,
  accounts
}: AsambleaTraspasoModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const toast = useToast();
  const queryClient = useQueryClient();
  const submitLock = useSubmitLock();
  const defaultPeriod = currentPeriod >= 1 && currentPeriod <= 4 ? currentPeriod : 1;
  const [selectedPeriod, setSelectedPeriod] = useState<number>(defaultPeriod);
  const [applyReservaLegal5Pct, setApplyReservaLegal5Pct] = useState(false);
  const [allowOverrideManual, setAllowOverrideManual] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedPeriod(currentPeriod >= 1 && currentPeriod <= 4 ? currentPeriod : 1);
    setApplyReservaLegal5Pct(false);
    setAllowOverrideManual(false);
  }, [isOpen, currentPeriod, companyId]);

  const { data: selectedPeriodLock } = useQuery({
    queryKey: queryKeys.periodLock(companyId, currentYear, selectedPeriod),
    queryFn: () => apiClient.getPeriodLock(companyId, currentYear, selectedPeriod),
    enabled: isOpen && Boolean(companyId) && selectedPeriod !== currentPeriod
  });

  const { data: yearPolizas = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: queryKeys.polizas(companyId, currentYear, 'ALL'),
    queryFn: () => apiClient.getPolizas(companyId, currentYear, 'ALL'),
    enabled: isOpen && Boolean(companyId)
  });

  const analysis = useMemo(
    () =>
      analyzeAsambleaTraspaso({
        companyId,
        ejercicio: currentYear,
        periodo: selectedPeriod,
        accounts,
        polizasInYear: yearPolizas,
        applyReservaLegal5Pct
      }),
    [companyId, currentYear, selectedPeriod, accounts, yearPolizas, applyReservaLegal5Pct]
  );

  const createMutation = useMutation({
    mutationFn: () => {
      if (!analysis.suggestedDraft) throw new Error('No hay borrador de traspaso disponible.');
      return apiClient.createPoliza({
        ...analysis.suggestedDraft,
        origin: 'MANUAL'
      });
    },
    onSuccess: (saved) => {
      invalidatePolizaRelatedQueries(queryClient, companyId);
      toast.success(`Traspaso de Asamblea ${saved.tipo} #${saved.folio} generado`);
      onClose();
    },
    onError: (err: unknown) =>
      toast.error(
        'Error al generar traspaso',
        toFriendlyErrorMessage(err, 'No fue posible generar la póliza de traspaso de asamblea.')
      )
  });

  const isSelectedPeriodLocked =
    selectedPeriod === currentPeriod ? isPeriodLocked : Boolean(selectedPeriodLock?.isLocked);
  const canSubmit =
    !isError &&
    !isLoading &&
    !isReadOnlyClient &&
    !isSelectedPeriodLocked &&
    Boolean(analysis.suggestedDraft) &&
    analysis.isAsambleaWindow &&
    (!analysis.hasExistingManualPoliza || allowOverrideManual);

  const submitDisabledReason = createMutation.isPending
    ? 'Generando póliza de traspaso...'
    : isError
      ? 'No se pudieron verificar las pólizas existentes del ejercicio'
      : isLoading
        ? 'Verificando pólizas existentes...'
        : isReadOnlyClient
          ? 'Modo solo lectura: no es posible generar pólizas'
          : isSelectedPeriodLocked
            ? 'El periodo seleccionado está bloqueado ante el SAT'
            : !analysis.isAsambleaWindow
              ? `Disponible únicamente en Periodos 01–04 (Enero–Abril ${currentYear}, Art. 181 LGSM)`
              : analysis.hasExistingManualPoliza && !allowOverrideManual
                ? 'Confirma el traspaso adicional en el aviso superior'
                : analysis.blockReason || (!analysis.suggestedDraft ? 'No hay borrador de traspaso disponible' : undefined);

  return {
    isOpen, onClose, currentYear, isReadOnlyClient, dialogRef, submitLock, selectedPeriod,
    setSelectedPeriod, applyReservaLegal5Pct, setApplyReservaLegal5Pct, allowOverrideManual,
    setAllowOverrideManual, isLoading, isError, error, refetch, analysis, createMutation,
    isSelectedPeriodLocked, canSubmit, submitDisabledReason
  };
}

export function AsambleaTraspasoModal(props: AsambleaTraspasoModalProps) {
  const estado = useTraspasoAsamblea(props);
  return <FormularioAsamblea {...estado} />;
}
