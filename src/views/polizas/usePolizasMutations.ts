import { useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import { wrapMutationWithLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries, POLIZA_INVALIDATION_SCOPES } from '../../lib/poliza-invalidation-scopes';
import { queryKeys } from '../../lib/query-keys';
import { formatCurrency, getDefaultDateForPeriod } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { buildInversePolizaDraft } from '../../shared/engine/poliza-productivity';
import type { Poliza } from '../../shared/types';
import { buildPolizaTemplateMovementsPayload, isPolizaPeriodLockedForScope } from './polizaEditorHelpers';
import { useContextoOperaciones, type UsePolizasMutationsParams } from './useContextoOperaciones';
import { useGuardadoAsiento } from './useGuardadoAsiento';
import { useBajasCierresYPedimentos } from './useBajasCierresYPedimentos';

export { POLIZA_INVALIDATION_SCOPES, type UsePolizasMutationsParams };

export function usePolizasMutations(params: UsePolizasMutationsParams) {
  const contexto = useContextoOperaciones(params);
  const {
    activeCompanyId, currentYear, currentPeriod, isPeriodLocked, isReadOnlyClient,
    periodLocksMap, tipo, concepto, movements, accounts, setConfirmReverseId, queryClient,
    toast, reversePolizaLock
  } = contexto;
  const { savePolizaMutation } = useGuardadoAsiento(contexto);
  const { deletePolizaMutation, closeYearMutation, createPedimentoMutation } = useBajasCierresYPedimentos(contexto);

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
      invalidatePolizaRelatedQueries(
        queryClient,
        'companyId' in saved ? saved.companyId : activeCompanyId
      );
      toast.success(`Póliza Inversa ${saved.tipo} #${saved.folio} Generada`, `Reversión balanceada por ${formatCurrency(saved.totalCargos)}.`);
    },
    onError: (err: unknown) => {
      toast.error('Error al generar póliza inversa', toFriendlyErrorMessage(err, 'No fue posible generar la póliza inversa.'));
    }
  });

  const reversePolizaMutation = useMemo(() => wrapMutationWithLock(rawReversePolizaMutation, reversePolizaLock), [rawReversePolizaMutation, reversePolizaLock]);

  const savePolizaTemplateMutation = useMutation({
    mutationFn: (templateName: string) => {
      if (isReadOnlyClient) throw new Error('Modo solo lectura: no se pueden guardar plantillas.');
      const cleanRows = buildPolizaTemplateMovementsPayload(movements, accounts);
      if (cleanRows.length < 2) {
        throw new Error('Captura al menos 2 partidas con cuenta e importe antes de guardar plantilla.');
      }
      return apiClient.createPolizaTemplate({
        companyId: activeCompanyId,
        name: templateName.trim(),
        tipo,
        conceptoDefault: concepto.trim() || templateName.trim(),
        movementsJson: cleanRows
      });
    },
    onSuccess: (tpl) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.polizaTemplates(activeCompanyId) });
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
      invalidatePolizaRelatedQueries(queryClient, activeCompanyId);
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
