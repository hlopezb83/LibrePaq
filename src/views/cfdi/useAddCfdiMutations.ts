import { useState, useEffect, useRef } from 'react';
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient, invalidateAccountingQueries, type AccountingQueryScope } from '../../lib/api-client';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import { formatCfdiBatchError, formatCfdiFriendlyError } from './cfdiDisplayHelpers';
import { deleteCfdisInBatches } from './cfdiXmlUploadHelpers';
import { sanitizeAllowEfos69B } from './cfdiContabilizarOptions';
import type { CfdiDocument, Poliza, SatBatchVerifyResult } from '../../shared/types';

function lockMut<TData, TError, TVars, TContext>(
  mut: UseMutationResult<TData, TError, TVars, TContext>,
  lock: ReturnType<typeof useSubmitLock>
): UseMutationResult<TData, TError, TVars, TContext> {
  const mutate: UseMutationResult<TData, TError, TVars, TContext>['mutate'] = (...args) => {
    void lock.runLocked(() => mut.mutateAsync(...args).catch(() => undefined));
  };
  return { ...mut, mutate };
}

const POLIZA_SCOPES: ReadonlyArray<AccountingQueryScope> = [
  'cfdis', 'polizas', 'accounts', 'account-ledger', 'reports',
  'dashboard', 'bank-reconciliation', 'fiscal-workpaper', 'diot', 'sat-xml'
];

type SatBatchApiClient = typeof apiClient & {
  verifyCfdisSatBatch?: (companyId: string, cfdiIds: string[]) => Promise<SatBatchVerifyResult>;
};

export interface UseAddCfdiMutationsParams {
  activeCompanyId: string;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  currentYear: number;
  currentPeriod: number;
  onUploadXmlSuccess?: () => void;
  onAutoPolizaSuccess?: () => void;
  setConfirmDeleteCfdiId: (id: string | null) => void;
  setSelectedCfdiIds: (ids: Set<string>) => void;
}

export function useAddCfdiMutations({
  activeCompanyId,
  isPeriodLocked,
  isReadOnlyClient = false,
  currentYear,
  currentPeriod,
  onUploadXmlSuccess,
  onAutoPolizaSuccess,
  setConfirmDeleteCfdiId,
  setSelectedCfdiIds
}: UseAddCfdiMutationsParams) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const polizaLock = useSubmitLock();
  const deleteLock = useSubmitLock();
  const satLock = useSubmitLock();
  const uploadSimLock = useSubmitLock();
  const latestCompanyIdRef = useRef(activeCompanyId);
  latestCompanyIdRef.current = activeCompanyId;
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;

type UploadCfdiPayload = { companyId: string; xmlRaw: string } | ForeignNoCfdiPayload;
type BatchAutoPolizaFn = (
  cfdiIds: string[],
  options?: { groupingMode?: BatchPolizaGroupingMode; allowEfos69B?: boolean; businessSegmentId?: string },
  onProgress?: (current: number, total: number) => void
) => Promise<{
  createdPolizas: Poliza[];
  count: number;
  failedCount?: number;
  errors?: Array<{ cfdiId: string; uuid?: string; error: string }>;
}>;

  const assertWriteAllowed = (roMsg: string, lockMsg: string) => {
    if (isWriteBlocked) throw new Error(isReadOnlyClient ? roMsg : lockMsg);
  };

  const uploadXmlMutation = useMutation({
    mutationFn: (params: UploadCfdiPayload) => {
      if (isReadOnlyClient) throw new Error('Acceso de solo lectura: no es posible importar comprobantes CFDI.');
      return (apiClient.uploadCfdi as (p: UploadCfdiPayload) => Promise<CfdiDocument>)(params);
    },
    onSuccess: (created) => {
      invalidateAccountingQueries(queryClient, ['cfdis', 'dashboard', 'fiscal-workpaper', 'diot', 'third-parties']);
      const tag = created.isForeignNoCfdi
        ? `Comprobante ${created.serie}-${created.folio} (${created.moneda} · Sin CFDI)`
        : `CFDI ${created.serie}-${created.folio} (${created.tipoComprobante} • ${created.uuid.slice(0, 8)}...)`;
      toast.success(`${tag} registrado en la Bóveda ADD.`);
      onUploadXmlSuccess?.();
    }
  });

  const autoPolizaMutation = useMutation({
    mutationFn: (params: {
      cfdiId: string; operationAccountCode?: string; counterAccountCode?: string; deductiblePct?: number;
      allowEfos69B?: boolean; allowOverAppliedCredit?: boolean; direction?: CfdiDocument['direction']; businessSegmentId?: string;
    }) => {
      assertWriteAllowed(
        'Acceso de solo lectura: no se pueden generar pólizas.',
        `El periodo P${String(currentPeriod).padStart(2, '0')}/${currentYear} está cerrado ante el SAT. No se pueden generar pólizas.`
      );
      const autoOptions = {
        operationAccountCode: params.operationAccountCode,
        counterAccountCode: params.counterAccountCode,
        ...(params.deductiblePct !== undefined ? { deductiblePct: params.deductiblePct } : {}),
        ...(sanitizeAllowEfos69B(params.direction, params.allowEfos69B) ? { allowEfos69B: true } : {}),
        ...(params.allowOverAppliedCredit === true ? { allowOverAppliedCredit: true } : {}),
        ...(params.businessSegmentId ? { businessSegmentId: params.businessSegmentId } : {})
      };
      return apiClient.autoPolizaFromCfdi(params.cfdiId, autoOptions);
    },
    onSuccess: (poliza) => {
      invalidateAccountingQueries(queryClient, POLIZA_SCOPES);
      onAutoPolizaSuccess?.();
      toast.success(`¡Póliza ${poliza.tipo} #${poliza.folio} generada por ${formatCurrency(poliza.totalCargos)}!`);
    },
    onError: (err: Error) => toast.error(formatCfdiFriendlyError(err, 'No se pudo generar la póliza del comprobante.'))
  });

  const deleteCfdiMutation = useMutation({
    mutationFn: (cfdiId: string) => {
      assertWriteAllowed(
        'Acceso de solo lectura: no es posible eliminar comprobantes.',
        'No es posible eliminar comprobantes en un periodo contable bloqueado ante el SAT.'
      );
      return apiClient.deleteCfdi(cfdiId);
    },
    onSuccess: () => {
      invalidateAccountingQueries(queryClient, ['cfdis', 'dashboard', 'fiscal-workpaper', 'diot']);
      setConfirmDeleteCfdiId(null);
      toast.success('Comprobante CFDI eliminado de la Bóveda ADD correctamente.');
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo eliminar el comprobante del ADD.'))
  });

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
        const res = await (apiClient.batchAutoPolizaFromCfdis as unknown as BatchAutoPolizaFn)(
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
      invalidateAccountingQueries(queryClient, POLIZA_SCOPES);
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
        toast.error(`Error en contabilización en lote: fallaron los ${failedCount} comprobantes.${firstErr ? ` ${firstErr}` : ''}`);
      } else if (failedCount > 0) {
        toast.warning(`Contabilización parcial: ${res.count} póliza(s) generada(s) y ${failedCount} bloqueado(s)/fallido(s).`);
      } else {
        toast.success(`¡Contabilización en lote exitosa! Se generaron ${res.count} pólizas cuadradas desde la Bóveda ADD.`);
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
      invalidateAccountingQueries(queryClient, ['cfdis', 'dashboard', 'fiscal-workpaper', 'diot']);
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
    mutationFn: (cfdiId: string) => {
      if (isReadOnlyClient) throw new Error('Acceso de solo lectura: validación SAT deshabilitada.');
      return apiClient.verifyCfdiSatStatus(cfdiId);
    },
    onSuccess: (res) => {
      invalidateAccountingQueries(queryClient, ['cfdis']);
      toast.info(`Estatus SAT (${res.uuid.slice(0, 8)}...): ${res.estadoSat} • Lista 69-B: ${res.validacionEfos}`);
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo consultar el estatus ante el SAT.'))
  });

  const [satBatchAlert, setSatBatchAlert] = useState<{
    cancelledWithPolizaCount: number; checkedCount: number; alerts: Array<{ cfdiId: string; uuid: string }>;
  } | null>(null);

  useEffect(() => {
    setSatBatchAlert(null);
  }, [activeCompanyId]);

  const verifySatBatchMutation = useMutation({
    mutationFn: async (cfdiIds: string[]) => {
      if (isReadOnlyClient) throw new Error('Acceso de solo lectura: validación SAT en lote deshabilitada.');
      const targetCompanyId = activeCompanyId;
      const client = apiClient as SatBatchApiClient;
      if (typeof client.verifyCfdisSatBatch !== 'function') {
        throw new Error('El servicio de validación SAT en lote aún no está disponible.');
      }
      return { result: await client.verifyCfdisSatBatch(targetCompanyId, cfdiIds), targetCompanyId };
    },
    onSuccess: ({ result: res, targetCompanyId }) => {
      void queryClient.invalidateQueries({ queryKey: ['cfdis', targetCompanyId] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard', targetCompanyId] });
      if (latestCompanyIdRef.current !== targetCompanyId) return;
      const failedCount = (res as { failedCount?: number }).failedCount ?? 0;
      const errs = (res as { errors?: Array<{ error: string }> }).errors ?? [];
      if (res.cancelledWithPolizaCount > 0) {
        const alerts = res.items.filter((i) => i.cancelledWithPoliza).map((i) => ({ cfdiId: i.cfdiId, uuid: i.uuid }));
        setSatBatchAlert({ cancelledWithPolizaCount: res.cancelledWithPolizaCount, checkedCount: res.checkedCount, alerts });
        toast.error(`Alerta SAT: ${res.cancelledWithPolizaCount} de ${res.checkedCount} CFDI(s) cancelados aún tienen póliza.${failedCount > 0 ? ` (${failedCount} sin respuesta SAT)` : ''}`);
      } else if (failedCount > 0 && res.updatedCount === 0 && res.checkedCount === 0) {
        setSatBatchAlert(null);
        const firstSatErr = errs[0]?.error ? formatCfdiBatchError(errs[0].error) : '';
        toast.error(`No se pudo verificar ningún CFDI ante el SAT (${failedCount} error(es)/timeout). ${firstSatErr}`.trim());
      } else if (failedCount > 0) {
        setSatBatchAlert(null);
        toast.warning(`Validación SAT parcial: ${res.checkedCount} verificados (${res.updatedCount} actualizados) y ${failedCount} con error/timeout del SAT.`);
      } else {
        setSatBatchAlert(null);
        toast.success(`Validación SAT en lote completada: ${res.checkedCount} comprobantes verificados (${res.updatedCount} actualizados).`);
      }
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo completar la validación SAT en lote.'))
  });

  return {
    uploadXmlMutation: lockMut(uploadXmlMutation, uploadSimLock),
    autoPolizaMutation: lockMut(autoPolizaMutation, polizaLock),
    deleteCfdiMutation: lockMut(deleteCfdiMutation, deleteLock),
    batchContabilizarMutation: lockMut(batchContabilizarMutation, polizaLock),
    batchDeleteMutation: lockMut(batchDeleteMutation, deleteLock),
    verifySatMutation: lockMut(verifySatMutation, satLock),
    verifySatBatchMutation: lockMut(verifySatBatchMutation, satLock),
    satBatchAlert,
    dismissSatBatchAlert: () => setSatBatchAlert(null),
    batchPartialAlert,
    dismissBatchPartialAlert: () => setBatchPartialAlert(null),
    batchProgress
  };
}
