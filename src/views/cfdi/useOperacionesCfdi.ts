import { eliminarCfdiConfirmado } from './cfdiProcesarLotes';
import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { invalidateCfdiRelatedQueries } from '../../lib/cfdi-invalidation-scopes';
import type { ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import { formatCfdiFriendlyError } from '../../lib/services/cfdi-display.helpers';
import { sanitizeAllowEfos69B } from './cfdiContabilizarOptions';
import type { CfdiDocument } from '../../shared/types';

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

export function useOperacionesCfdi({
  activeCompanyId,
  isPeriodLocked,
  isReadOnlyClient = false,
  currentYear,
  currentPeriod,
  onUploadXmlSuccess,
  onAutoPolizaSuccess,
  setConfirmDeleteCfdiId,
  setSelectedCfdiIds
}: UseAddCfdiMutationsParams, client: Pick<typeof apiClient, 'uploadCfdi' | 'autoPolizaFromCfdi' | 'deleteCfdi'> = apiClient) {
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

  const assertWriteAllowed = (roMsg: string, lockMsg: string) => {
    if (isWriteBlocked) throw new Error(isReadOnlyClient ? roMsg : lockMsg);
  };

  const uploadXmlMutation = useMutation({
    mutationFn: (params: UploadCfdiPayload) => {
      if (isReadOnlyClient) throw new Error('Acceso de solo lectura: no es posible importar comprobantes CFDI.');
      return client.uploadCfdi(params);
    },
    onSuccess: (created) => {
      invalidateCfdiRelatedQueries(queryClient, created.companyId || activeCompanyId);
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
      return client.autoPolizaFromCfdi(params.cfdiId, autoOptions);
    },
    onSuccess: (poliza) => {
      invalidatePolizaRelatedQueries(queryClient, poliza.companyId || activeCompanyId);
      onAutoPolizaSuccess?.();
      toast.success(`Póliza ${poliza.tipo} #${poliza.folio} generada`, `Total de ${formatCurrency(poliza.totalCargos)}.${poliza.reviewStatus === 'BORRADOR' ? ' Pendiente de aprobación en Pólizas.' : ''}`);
    },
    onError: (err: Error) => toast.error(formatCfdiFriendlyError(err, 'No se pudo generar la póliza del comprobante.'))
  });

  const deleteCfdiMutation = useMutation({
    mutationFn: async (cfdiId: string) => {
      assertWriteAllowed(
        'Acceso de solo lectura: no es posible eliminar comprobantes.',
        'No es posible eliminar comprobantes en un periodo contable bloqueado ante el SAT.'
      );
      const targetCompanyId = activeCompanyId;
      await eliminarCfdiConfirmado(cfdiId, client);
      return { targetCompanyId };
    },
    onSuccess: ({ targetCompanyId }) => {
      invalidateCfdiRelatedQueries(queryClient, targetCompanyId);
      setConfirmDeleteCfdiId(null);
      toast.success('Comprobante CFDI eliminado de la Bóveda ADD correctamente.');
    },
    onError: (err: Error) => toast.error(toFriendlyErrorMessage(err, 'No se pudo eliminar el comprobante del ADD.'))
  });

  return {
    activeCompanyId, isReadOnlyClient, setSelectedCfdiIds, queryClient, toast, polizaLock,
    deleteLock, satLock, uploadSimLock, latestCompanyIdRef, isWriteBlocked,
    assertWriteAllowed, uploadXmlMutation, autoPolizaMutation, deleteCfdiMutation
  };
}
