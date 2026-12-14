import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';

interface Reclasificacion {
  companyId: string;
  currentYear: number;
  isReadOnlyClient: boolean;
  overlapsLockedPeriod: boolean;
  lockedPeriodsLabel: string;
  fromAccountId: string;
  toAccountId: string;
  minPeriod: number;
  maxPeriod: number;
  onClose: () => void;
  setFormError: (message: string) => void;
  submitLock: ReturnType<typeof useSubmitLock>;
}

export function useReclasificarMovimientos({
  companyId, currentYear, isReadOnlyClient, overlapsLockedPeriod, lockedPeriodsLabel,
  fromAccountId, toAccountId, minPeriod, maxPeriod, onClose, setFormError, submitLock
}: Reclasificacion) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: async () => {
      if (isReadOnlyClient) {
        throw new Error('Acceso de solo lectura: no puedes reclasificar cuentas.');
      }
      if (overlapsLockedPeriod) {
        throw new Error(
          `El rango seleccionado incluye periodos bloqueados (${lockedPeriodsLabel}/${currentYear}).`
        );
      }
      if (!fromAccountId || !toAccountId) {
        throw new Error('Selecciona cuenta origen y cuenta destino.');
      }
      if (fromAccountId === toAccountId) {
        throw new Error('La cuenta origen y la cuenta destino deben ser distintas.');
      }
      return apiClient.reclassifyAccountMovements({
        companyId,
        fromAccountId,
        toAccountId,
        ejercicio: currentYear,
        periodFrom: minPeriod,
        periodTo: maxPeriod
      });
    },
    onSuccess: (res) => {
      invalidatePolizaRelatedQueries(queryClient, companyId);
      if (res.updatedMovementsCount === 0) {
        toast.info('Sin movimientos por reclasificar', 'No se encontraron partidas en la cuenta origen dentro del rango seleccionado.');
      } else {
        toast.success(
          'Reclasificación Masiva Completada',
          `Se reclasificaron ${res.updatedMovementsCount} movimiento(s) en ${res.affectedPolizasCount} póliza(s).`
        );
      }
      onClose();
    },
    onError: (err: unknown) => {
      const msg = toFriendlyErrorMessage(err, 'No fue posible completar la reclasificación de cuenta.');
      setFormError(msg);
      toast.error('Error al reclasificar cuenta', msg);
    },
    onSettled: () => submitLock.release()
  });
}
