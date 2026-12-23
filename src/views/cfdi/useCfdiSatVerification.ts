import { useMutation } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { invalidateCfdiRelatedQueries } from '../../lib/cfdi-invalidation-scopes';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { useOperacionesCfdi } from './useOperacionesCfdi';

type VerificationContext = Pick<ReturnType<typeof useOperacionesCfdi>,
  'activeCompanyId' | 'isReadOnlyClient' | 'latestCompanyIdRef' | 'queryClient' | 'toast'>;

export function useCfdiSatVerification({
  activeCompanyId, isReadOnlyClient, latestCompanyIdRef, queryClient, toast
}: VerificationContext) {
  return useMutation({
    mutationFn: async (cfdiId: string) => {
      if (isReadOnlyClient) throw new Error('Acceso de solo lectura: validación SAT deshabilitada.');
      const targetCompanyId = activeCompanyId;
      const res = await apiClient.verifyCfdiSatStatus(cfdiId);
      return { res, targetCompanyId };
    },
    onSuccess: ({ res, targetCompanyId }) => {
      invalidateCfdiRelatedQueries(queryClient, targetCompanyId);
      if (latestCompanyIdRef.current !== targetCompanyId) return;
      if (res.modoConsulta === 'OFFLINE_UNVERIFIED') {
        toast.warning('Sin verificar', 'La consulta no quedó confirmada. El estado guardado puede estar desactualizado.');
        return;
      }
      if (res.cancelledWithPoliza) {
        toast.error('Comprobante cancelado con póliza', 'Revisa el movimiento bancario, el sustituto y la póliza antes de corregir.');
        return;
      }
      toast.info(`Estatus SAT (${res.uuid.slice(0, 8)}...)`, `Estatus: ${res.estadoSat} · Lista 69-B: ${res.validacionEfos}.`);
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo consultar el estatus ante el SAT.'))
  });
}
