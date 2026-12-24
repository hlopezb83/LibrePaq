import { useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import { wrapMutationWithLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { queryKeys } from '../../lib/query-keys';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { parseCalendarDate } from '../../shared/date-utils';
import { isPolizaPeriodLockedForScope } from './polizaEditorHelpers';
import { buildPedimentoMovementsForAccounts } from './pedimentoMovements';
import { type useContextoOperaciones } from './useContextoOperaciones';
import { validarBancosDePoliza } from './bancosDePoliza';

export function useBajasCierresYPedimentos(contexto: ReturnType<typeof useContextoOperaciones>) {
  const {
    activeCompanyId, currentYear, currentPeriod, isPeriodLocked, isPeriod13Locked,
    isReadOnlyClient, periodScope, periodLocksMap, polizas, accounts, onPedimentoSuccess,
    setConfirmDeleteId, queryClient, toast, deletePolizaLock, pedimentoLock, isWriteBlocked
  } = contexto;

  const rawDeletePolizaMutation = useMutation({
    mutationFn: async (id: string) => {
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
      const result = await apiClient.deletePoliza(id);
      if (result?.deleted !== true) throw Error('No se confirmó la eliminación de la póliza.');
      return result;
    },
    onSuccess: () => {
      invalidatePolizaRelatedQueries(queryClient, activeCompanyId);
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
    () => wrapMutationWithLock(rawDeletePolizaMutation, deletePolizaLock),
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
      const result = await apiClient.closeYearPoliza(activeCompanyId, currentYear);
      if (result?.closed !== true) throw Error('No se confirmó el cierre anual.');
      return result;
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies() });
      invalidatePolizaRelatedQueries(queryClient, activeCompanyId);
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
      validarBancosDePoliza(activeCompanyId, pedimentoData.fecha, accounts, mappedMovements);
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
      invalidatePolizaRelatedQueries(queryClient, activeCompanyId);
      onPedimentoSuccess?.();
      toast.success('Pedimento Registrado', 'La póliza de importación aduanal se generó y cuadró con éxito.');
    },
    onError: (err: unknown) => {
      toast.error('Error al registrar pedimento', toFriendlyErrorMessage(err, 'No fue posible registrar la póliza de pedimento.'));
    }
  });

  const createPedimentoMutation = useMemo(() => wrapMutationWithLock(rawCreatePedimentoMutation, pedimentoLock), [rawCreatePedimentoMutation, pedimentoLock]);

  return { deletePolizaMutation, closeYearMutation, createPedimentoMutation };
}
