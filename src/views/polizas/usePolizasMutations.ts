import { type RefObject, useMemo } from 'react';
import { type MutateOptions, type UseMutationResult, useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { ronda11Client } from '../../lib/clients/templates-segments.client';
import { formatCurrency, getDefaultDateForPeriod } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { parseCalendarDate } from '../../shared/date-utils';
import { buildInversePolizaDraft } from '../../shared/engine/poliza-productivity';
import type { AccountWithBalance, Poliza, PolizaType } from '../../shared/types';
import type { DraftMovement } from './PolizaEditorModal';
import type { PolizaPeriodScope } from './filterPolizas';
import {
  buildPolizaTemplateMovementsPayload,
  buildSavePolizaPayload,
  isPolizaPeriodLockedForScope,
  POLIZA_INVALIDATION_SCOPES,
  resolveDraftTargetPeriod
} from './polizaEditorHelpers';
import { buildPedimentoMovementsForAccounts } from './pedimentoMovements';

export { POLIZA_INVALIDATION_SCOPES };

function lockMutation<TData, TError, TVariables, TContext>(
  mutation: UseMutationResult<TData, TError, TVariables, TContext>,
  lock: ReturnType<typeof useSubmitLock>
) {
  return {
    ...mutation,
    mutate: (variables: TVariables, options?: MutateOptions<TData, TError, TVariables, TContext>) => {
      if (!lock.tryAcquire()) return;
      mutation.mutate(variables, { ...options, onSettled: (...a) => { lock.release(); options?.onSettled?.(...a); } });
    },
    mutateAsync: (variables: TVariables, options?: MutateOptions<TData, TError, TVariables, TContext>) =>
      lock.runLocked(() => mutation.mutateAsync(variables, options))
  };
}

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

export function usePolizasMutations({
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

  const savePolizaMutation = useMutation({
    mutationFn: async () => {
      const targetPeriod = resolveDraftTargetPeriod({
        editingPolizaId,
        editingPolizaPeriodo,
        fecha,
        currentYear,
        currentPeriod
      });
      const targetPeriodLocked = isPolizaPeriodLockedForScope({
        periodScope,
        periodo: targetPeriod,
        isPeriodLocked,
        periodLocksMap
      });
      if (isReadOnlyClient || targetPeriodLocked) {
        throw new Error(
          isReadOnlyClient
            ? 'Acceso de solo lectura: no se pueden registrar o modificar pólizas.'
            : `El periodo P${String(targetPeriod ?? currentPeriod).padStart(2, '0')}/${currentYear} se encuentra bloqueado ante el SAT. No se pueden registrar o modificar pólizas.`
        );
      }
      const built = buildSavePolizaPayload({
        companyId: activeCompanyId,
        editingPolizaId,
        editingPolizaPeriodo,
        currentYear,
        currentPeriod,
        tipo,
        fecha,
        concepto,
        cfdiUuid,
        cfdiUuids,
        movements
      });
      return built.isEdit
        ? apiClient.updatePoliza(built.id, built.payload)
        : apiClient.createPoliza(built.payload);
    },
    onSuccess: (saved) => {
      setConfirmReverseId?.(null);
      invalidateAccountingQueries(queryClient, POLIZA_INVALIDATION_SCOPES);
      onSaveSuccess?.();
      dialogRef?.current?.close();
      if ('tipo' in saved) {
        toast.success(
          `Póliza ${saved.tipo} #${saved.folio} Registrada`,
          `Sumas iguales cuadradas por ${formatCurrency(saved.totalCargos)}.`
        );
      } else {
        toast.success(
          'Póliza Actualizada',
          'Los cambios en el asiento contable se guardaron correctamente.'
        );
      }
    },
    onError: (err: unknown) => {
      const msg = toFriendlyErrorMessage(err, 'No fue posible guardar la póliza contable.');
      setFormError(msg);
      toast.error('Error al guardar póliza', msg);
    }
  });

  const rawDeletePolizaMutation = useMutation({
    mutationFn: (id: string) => {
      const targetPol = polizas.find((p) => p.id === id);
      const targetLocked = isPolizaPeriodLockedForScope({
        periodScope,
        periodo: targetPol?.periodo,
        isPeriodLocked,
        periodLocksMap
      });
      if (isReadOnlyClient || targetLocked) {
        throw new Error(
          isReadOnlyClient
            ? 'Acceso de solo lectura: no se pueden eliminar pólizas.'
            : 'El periodo contable está bloqueado ante el SAT.'
        );
      }
      return apiClient.deletePoliza(id);
    },
    onSuccess: () => {
      invalidateAccountingQueries(queryClient, POLIZA_INVALIDATION_SCOPES);
      setConfirmDeleteId(null);
      toast.success('Póliza Eliminada', 'El asiento y sus movimientos fueron revertidos.');
    },
    onError: (err: unknown) => {
      toast.error(
        'Error al eliminar póliza',
        toFriendlyErrorMessage(err, 'No fue posible eliminar la póliza.')
      );
    }
  });

  const deletePolizaMutation = useMemo(
    () => lockMutation(rawDeletePolizaMutation, deletePolizaLock),
    [rawDeletePolizaMutation, deletePolizaLock]
  );

  const closeYearMutation = useMutation({
    mutationFn: async () => {
      if (isReadOnlyClient || isPeriod13Locked) {
        throw new Error(
          isReadOnlyClient
            ? 'Acceso de solo lectura: no es posible ejecutar el cierre anual.'
            : 'El Periodo 13 (Cierre Anual) está bloqueado ante el SAT.'
        );
      }
      if (!currentYear) throw new Error('Año no definido');
      const closeYearFn = apiClient.closeYearPoliza as (
        companyId: string,
        ejercicio?: number
      ) => Promise<{ closed: boolean; polizaId: string; utilidadTraspasada: number }>;
      return closeYearFn(activeCompanyId, currentYear);
    },
    onSuccess: (res) => {
      invalidateAccountingQueries(queryClient, ['companies', ...POLIZA_INVALIDATION_SCOPES]);
      toast.success(
        `Cierre Anual ${currentYear} Registrado`,
        `Se generó la póliza de cierre en Periodo 13 con utilidad/pérdida de ${formatCurrency(res.utilidadTraspasada)}.`
      );
    },
    onError: (err: unknown) => {
      toast.error('Error en Cierre Anual', toFriendlyErrorMessage(err, 'No fue posible ejecutar el cierre anual.'));
    }
  });

  const rawCreatePedimentoMutation = useMutation({
    mutationFn: (pedimentoData: {
      tipo: 'EGRESO' | 'DIARIO'; fecha: string; concepto: string;
      movements: Array<{ accountCode: string; concepto: string; cargo: number; abono: number }>;
    }) => {
      if (isWriteBlocked) {
        throw new Error(
          isReadOnlyClient
            ? 'Acceso de solo lectura: no se pueden registrar pedimentos.'
            : `El periodo P${String(currentPeriod).padStart(2, '0')}/${currentYear} está bloqueado ante el SAT.`
        );
      }
      const mappedMovements = buildPedimentoMovementsForAccounts(pedimentoData.movements, accounts);
      return apiClient.createPoliza({
        companyId: activeCompanyId,
        tipo: pedimentoData.tipo,
        fecha: pedimentoData.fecha,
        periodo: currentPeriod === 13 && parseCalendarDate(pedimentoData.fecha, currentYear, 12).month === 12 ? 13 : undefined,
        concepto: pedimentoData.concepto,
        movements: mappedMovements
      });
    },
    onSuccess: () => {
      invalidateAccountingQueries(queryClient, POLIZA_INVALIDATION_SCOPES);
      onPedimentoSuccess?.();
      toast.success('Pedimento Registrado', 'La póliza de importación aduanal se generó y cuadró con éxito.');
    },
    onError: (err: unknown) => {
      toast.error('Error al registrar pedimento', toFriendlyErrorMessage(err, 'No fue posible registrar la póliza de pedimento.'));
    }
  });

  const createPedimentoMutation = useMemo(() => lockMutation(rawCreatePedimentoMutation, pedimentoLock), [rawCreatePedimentoMutation, pedimentoLock]);

  const rawReversePolizaMutation = useMutation({
    mutationFn: (poliza: Poliza) => {
      const targetPeriod = currentPeriod ?? poliza.periodo;
      const targetLocked = isPolizaPeriodLockedForScope({ periodScope: 'CURRENT', periodo: targetPeriod, isPeriodLocked, periodLocksMap });
      if (isReadOnlyClient || targetLocked) {
        throw new Error(
          isReadOnlyClient
            ? 'Acceso de solo lectura: no se pueden generar pólizas inversas.'
            : `El periodo P${String(targetPeriod).padStart(2, '0')}/${currentYear} está bloqueado ante el SAT.`
        );
      }
      const targetFecha = getDefaultDateForPeriod(currentYear, targetPeriod);
      const draft = buildInversePolizaDraft(poliza, { fecha: targetFecha, periodo: targetPeriod });
      return apiClient.createPoliza({ ...draft, reversedPolizaId: poliza.id, systemJobKey: `REVERSE:${poliza.id}` });
    },
    onSuccess: (saved) => {
      setConfirmReverseId?.(null);
      invalidateAccountingQueries(queryClient, POLIZA_INVALIDATION_SCOPES);
      toast.success(`Póliza Inversa ${saved.tipo} #${saved.folio} Generada`, `Reversión balanceada por ${formatCurrency(saved.totalCargos)}.`);
    },
    onError: (err: unknown) => {
      toast.error('Error al generar póliza inversa', toFriendlyErrorMessage(err, 'No fue posible generar la póliza inversa.'));
    }
  });

  const reversePolizaMutation = useMemo(() => lockMutation(rawReversePolizaMutation, reversePolizaLock), [rawReversePolizaMutation, reversePolizaLock]);

  const savePolizaTemplateMutation = useMutation({
    mutationFn: (templateName: string) => {
      if (isReadOnlyClient) throw new Error('Modo solo lectura: no se pueden guardar plantillas.');
      const cleanRows = buildPolizaTemplateMovementsPayload(movements, accounts);
      if (cleanRows.length < 2) {
        throw new Error('Captura al menos 2 partidas con cuenta e importe antes de guardar plantilla.');
      }
      return ronda11Client.createPolizaTemplate({
        companyId: activeCompanyId,
        name: templateName.trim(),
        tipo,
        conceptoDefault: concepto.trim() || templateName.trim(),
        movementsJson: cleanRows
      });
    },
    onSuccess: (tpl) => {
      queryClient.invalidateQueries({ queryKey: ['poliza-templates', activeCompanyId] });
      toast.success(`Plantilla "${tpl.name}" guardada`, 'Disponible en 1 clic desde el editor o Pre-pólizas.');
    },
    onError: (err: unknown) => {
      toast.error(
        'No se pudo guardar plantilla',
        toFriendlyErrorMessage(err, 'No fue posible guardar la plantilla de póliza.')
      );
    }
  });

  const reviewStatusMutation = useMutation({
    mutationFn: ({ polizaId, reviewStatus }: { polizaId: string; reviewStatus: 'BORRADOR' | 'REVISADA' | 'APROBADA' }) =>
      apiClient.transitionPolizaReviewStatus(activeCompanyId, polizaId, reviewStatus),
    onSuccess: (_res, vars) => {
      invalidateAccountingQueries(queryClient, POLIZA_INVALIDATION_SCOPES);
      const label = vars.reviewStatus === 'APROBADA' ? 'Aprobada' : vars.reviewStatus === 'REVISADA' ? 'Enviada a revisión' : 'Devuelta a borrador';
      toast.success(`Póliza ${label}`, 'El estatus de revisión se actualizó correctamente.');
    },
    onError: (err: unknown) => {
      toast.error('No se pudo cambiar el estatus', toFriendlyErrorMessage(err, 'Error al actualizar el estatus de revisión.'));
    }
  });

  return {
    savePolizaMutation,
    deletePolizaMutation,
    closeYearMutation,
    createPedimentoMutation,
    reversePolizaMutation,
    savePolizaTemplateMutation,
    reviewStatusMutation
  };
}
