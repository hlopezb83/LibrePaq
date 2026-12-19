import { useState, useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import { wrapMutationWithLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { invalidateCfdiRelatedQueries } from '../../lib/cfdi-invalidation-scopes';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import { formatCfdiBatchError, formatCfdiFriendlyError } from '../../lib/services/cfdi-display.helpers';
import { deleteCfdisInBatches } from './cfdiXmlUploadHelpers';
import { useOperacionesCfdi, type UseAddCfdiMutationsParams } from './useOperacionesCfdi';
export type { UseAddCfdiMutationsParams };

export function useAddCfdiMutations(params: UseAddCfdiMutationsParams) {
  const datos = useOperacionesCfdi(params);
  const {
    activeCompanyId, isReadOnlyClient, setSelectedCfdiIds, queryClient, toast, polizaLock,
    deleteLock, satLock, uploadSimLock, latestCompanyIdRef, isWriteBlocked,
    assertWriteAllowed, uploadXmlMutation, autoPolizaMutation, deleteCfdiMutation
  } = datos;

  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(null);
  const [batchPartialAlert, setBatchPartialAlert] = useState<{
    title: string; summary: string; items: Array<{ id: string; uuid?: string; error: string }>;
  } | null>(null);

  useEffect(() => { setBatchPartialAlert(null); }, [activeCompanyId]);

  const batchContabilizarMutation = useMutation({
    mutationFn: async (input: string[] | { ids: string[]; groupingMode?: BatchPolizaGroupingMode; allowEfos69B?: boolean; businessSegmentId?: string }) => {
      assertWriteAllowed('Acceso de solo lectura: no es posible contabilizar en lote.', 'Periodo bloqueado ante el SAT. No es posible contabilizar en lote.');
      const targetCompanyId = activeCompanyId;
      const ids = Array.isArray(input) ? input : input.ids;
      const groupingMode = Array.isArray(input) ? 'PER_CFDI' : (input.groupingMode ?? 'PER_CFDI');
      const allowEfos69B = Array.isArray(input) ? false : Boolean(input.allowEfos69B);
      const businessSegmentId = Array.isArray(input) ? undefined : input.businessSegmentId;
      setBatchProgress({ current: 0, total: ids.length });
      try {
        const res = await apiClient.batchAutoPolizaFromCfdis(
          ids,
          {
            groupingMode,
            ...(allowEfos69B ? { allowEfos69B } : {}),
            ...(businessSegmentId ? { businessSegmentId } : {})
          },
          (current, total) => { if (latestCompanyIdRef.current === targetCompanyId) setBatchProgress({ current, total }); }
        );
        return { ...res, targetCompanyId };
      } finally {
        setBatchProgress(null);
      }
    },
    onSuccess: (res) => {
      invalidatePolizaRelatedQueries(queryClient, res.targetCompanyId);
      if (latestCompanyIdRef.current !== res.targetCompanyId) return;
      setSelectedCfdiIds(new Set());
      const errors = res.errors ?? [];
      const failedCount = res.failedCount ?? (res as { failed?: number }).failed ?? errors.length;
      const efosCount = errors.filter((e) => e.error.includes('EFOS_69B_BLOCKED') || e.error.includes('69-B')).length;
      const friendlyItems = errors.map((e) => ({ id: e.cfdiId, uuid: e.uuid, error: formatCfdiBatchError(e.error) }));
      const firstErr = friendlyItems[0]?.error || '';
      if (failedCount > 0) {
        setBatchPartialAlert({
          title: efosCount > 0
            ? `Alerta 69-B SAT: ${efosCount} comprobante(s) EFOS bloqueado(s) en lote (${res.count} pólizas creadas)`
            : res.count === 0 ? `No se pudo contabilizar ninguno de los ${failedCount} comprobantes`
            : `Contabilización parcial: ${res.count} póliza(s) generada(s) y ${failedCount} con error`,
          summary: firstErr || 'Revisa el detalle de cada comprobante rechazado.',
          items: friendlyItems
        });
      } else {
        setBatchPartialAlert(null);
      }
      if (res.count === 0 && failedCount > 0) {
        toast.error('Error en contabilización en lote', `Fallaron ${failedCount} comprobante(s).${firstErr ? ` ${firstErr}` : ''}`);
      } else if (failedCount > 0) {
        toast.warning('Contabilización parcial', `${res.count} póliza(s) generada(s) y ${failedCount} bloqueado(s) o fallido(s).`);
      } else {
        toast.success('Contabilización en lote completada', `Se generaron ${res.count} pólizas cuadradas en la Bóveda ADD.`);
      }
    },
    onError: (err: Error) => toast.error(formatCfdiFriendlyError(err, 'No se pudo completar la contabilización en lote.'))
  });

  useEffect(() => {
    if (!batchContabilizarMutation.isPending) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [batchContabilizarMutation.isPending]);

  const batchDeleteMutation = useMutation({
    mutationFn: async (ids: string[]) => {
      if (isWriteBlocked) {
        throw new Error(
          isReadOnlyClient
            ? 'Acceso de solo lectura: no es posible eliminar comprobantes.'
            : 'No es posible eliminar comprobantes en un periodo bloqueado.'
        );
      }
      const targetCompanyId = activeCompanyId;
      const res = await deleteCfdisInBatches(ids);
      if (res.deletedCount === 0 && res.failures.length > 0) {
        throw new Error(res.failures[0]?.error || 'No se pudieron eliminar los comprobantes seleccionados.');
      }
      return { ...res, targetCompanyId };
    },
    onSuccess: ({ deletedCount, failures, targetCompanyId }) => {
      invalidateCfdiRelatedQueries(queryClient, targetCompanyId);
      if (latestCompanyIdRef.current !== targetCompanyId) return;
      setSelectedCfdiIds(new Set());
      if (failures.length > 0) {
        const friendlyFailures = failures.map((f) => ({ id: f.id, error: formatCfdiBatchError(f.error) }));
        setBatchPartialAlert({
          title: `Eliminación parcial: ${deletedCount} eliminado(s) y ${failures.length} con error`,
          summary: friendlyFailures[0]?.error || 'Algunos comprobantes ya estaban contabilizados o protegidos.',
          items: friendlyFailures
        });
        toast.warning(`${deletedCount} comprobantes eliminados; ${failures.length} no pudieron eliminarse.`);
      } else {
        setBatchPartialAlert(null);
        toast.success(`${deletedCount} comprobantes CFDI eliminados de la Bóveda ADD.`);
      }
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudieron eliminar los comprobantes seleccionados.'))
  });

  const verifySatMutation = useMutation({
    mutationFn: async (cfdiId: string) => {
      if (isReadOnlyClient) throw new Error('Acceso de solo lectura: validación SAT deshabilitada.');
      const targetCompanyId = activeCompanyId;
      const res = await apiClient.verifyCfdiSatStatus(cfdiId);
      return { res, targetCompanyId };
    },
    onSuccess: ({ res, targetCompanyId }) => {
      invalidateCfdiRelatedQueries(queryClient, targetCompanyId);
      toast.info(`Estatus SAT (${res.uuid.slice(0, 8)}...)`, `Estatus: ${res.estadoSat} · Lista 69-B: ${res.validacionEfos}.`);
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo consultar el estatus ante el SAT.'))
  });

  const [satBatchAlert, setSatBatchAlert] = useState<{
    cancelledWithPolizaCount: number; checkedCount: number; alerts: Array<{ cfdiId: string; uuid: string }>;
  } | null>(null);

  useEffect(() => { setSatBatchAlert(null); }, [activeCompanyId]);

  const verifySatBatchMutation = useMutation({
    mutationFn: async (cfdiIds: string[]) => {
      if (isReadOnlyClient) throw new Error('Acceso de solo lectura: validación SAT en lote deshabilitada.');
      const targetCompanyId = activeCompanyId;
      if (typeof apiClient.verifyCfdisSatBatch !== 'function') {
        throw new Error('El servicio de validación SAT en lote aún no está disponible.');
      }
      return { result: await apiClient.verifyCfdisSatBatch(targetCompanyId, cfdiIds), targetCompanyId };
    },
    onSuccess: ({ result: res, targetCompanyId }) => {
      invalidateCfdiRelatedQueries(queryClient, targetCompanyId);
      if (latestCompanyIdRef.current !== targetCompanyId) return;
      const failedCount = res.failedCount ?? 0;
      const errs = res.errors ?? [];
      if (res.cancelledWithPolizaCount > 0) {
        const alerts = res.items.filter((i) => i.cancelledWithPoliza).map((i) => ({ cfdiId: i.cfdiId, uuid: i.uuid }));
        setSatBatchAlert({ cancelledWithPolizaCount: res.cancelledWithPolizaCount, checkedCount: res.checkedCount, alerts });
        toast.error('CFDIs cancelados con póliza', `${res.cancelledWithPolizaCount} de ${res.checkedCount} CFDI(s) cancelados aún tienen póliza.${failedCount > 0 ? ` (${failedCount} sin respuesta del SAT)` : ''}`);
      } else if (failedCount > 0 && res.updatedCount === 0 && res.checkedCount === 0) {
        setSatBatchAlert(null);
        const firstSatErr = errs[0]?.error ? formatCfdiBatchError(errs[0].error) : '';
        toast.error('No se pudo verificar ningún CFDI', `${failedCount} sin respuesta del SAT.${firstSatErr ? ` ${firstSatErr}` : ''}`);
      } else if (failedCount > 0) {
        setSatBatchAlert(null);
        toast.warning('Validación SAT parcial', `${res.checkedCount} verificados (${res.updatedCount} actualizados) y ${failedCount} sin respuesta del SAT.`);
      } else {
        setSatBatchAlert(null);
        toast.success('Validación SAT en lote completada', `${res.checkedCount} comprobantes verificados (${res.updatedCount} actualizados).`);
      }
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo completar la validación SAT en lote.'))
  });

  return {
    uploadXmlMutation: wrapMutationWithLock(uploadXmlMutation, uploadSimLock),
    autoPolizaMutation: wrapMutationWithLock(autoPolizaMutation, polizaLock),
    deleteCfdiMutation: wrapMutationWithLock(deleteCfdiMutation, deleteLock),
    batchContabilizarMutation: wrapMutationWithLock(batchContabilizarMutation, polizaLock),
    batchDeleteMutation: wrapMutationWithLock(batchDeleteMutation, deleteLock),
    verifySatMutation: wrapMutationWithLock(verifySatMutation, satLock),
    verifySatBatchMutation: wrapMutationWithLock(verifySatBatchMutation, satLock),
    satBatchAlert,
    dismissSatBatchAlert: () => setSatBatchAlert(null),
    batchPartialAlert,
    dismissBatchPartialAlert: () => setBatchPartialAlert(null),
    batchProgress
  };
}
