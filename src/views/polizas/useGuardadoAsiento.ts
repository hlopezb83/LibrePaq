import { avisarCambioPoliza } from '../../lib/aviso-poliza';
import { useMutation } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { buildSavePolizaPayload, isPolizaPeriodLockedForScope, resolveDraftTargetPeriod } from './polizaEditorHelpers';
import { type useContextoOperaciones } from './useContextoOperaciones';
import { validarBancosDePoliza } from './bancosDePoliza';

export function useGuardadoAsiento(contexto: ReturnType<typeof useContextoOperaciones>) {
  const {
    activeCompanyId, currentYear, currentPeriod, isPeriodLocked, isReadOnlyClient,
    periodScope, periodLocksMap, editingPolizaId, editingPolizaPeriodo, tipo, fecha, concepto,
    cfdiUuid, cfdiUuids, movements, dialogRef, onSaveSuccess, setFormError,
    setConfirmReverseId, queryClient, toast
  } = contexto;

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
      validarBancosDePoliza(activeCompanyId, fecha, contexto.accounts, movements);
      const current = contexto.polizas.find(p => p.id === editingPolizaId && p.companyId === activeCompanyId);
      const unlinked = new Set(current?.movements.filter(row => !row.cfdiUuid).map(row => row.id));
      const built = buildSavePolizaPayload({
        companyId: activeCompanyId,
        preserveUnlinkedCfdi: movements.some(row => row.cfdiUuid === null && row._rowId && unlinked.has(row._rowId)),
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
      if (!built.isEdit) return apiClient.createPoliza(built.payload);
      const result = await apiClient.updatePoliza(built.id, built.payload);
      if (result?.updated !== true) throw Error('No se confirmó la actualización de la póliza.');
      return result;
    },
    onSuccess: async (saved) => {
      avisarCambioPoliza('companyId' in saved ? saved.companyId : activeCompanyId);
      setConfirmReverseId?.(null);
      invalidatePolizaRelatedQueries(
        queryClient,
        'companyId' in saved ? saved.companyId : activeCompanyId
      );
      if (editingPolizaId) {
        // Esperar las lecturas ya iniciadas por la invalidación sin duplicar peticiones.
        await queryClient.refetchQueries({ queryKey: ['polizas', activeCompanyId], type: 'active', fetchStatus: 'fetching' },
          { cancelRefetch: false });
      }
      onSaveSuccess?.();
      dialogRef?.current?.close();
      if ('tipo' in saved) {
        toast.success(
          `Póliza ${saved.tipo} #${saved.folio} Registrada`,
          `Cargos ${formatCurrency(saved.totalCargos)} · Abonos ${formatCurrency(saved.totalAbonos)}.`
        );
      } else {
        const edited = contexto.polizas.find(p => p.id === editingPolizaId);
        toast.success(
          edited ? `Póliza Actualizada · ${tipo} #${edited.folio}` : 'Póliza Actualizada',
          'Los cambios en el asiento contable se guardaron correctamente.'
        );
      }
    },
    onError: (err: unknown) => {
      const msg = toFriendlyErrorMessage(err, 'No fue posible guardar la póliza contable.');
      setFormError(msg);
    }
  });

  return { savePolizaMutation };
}
