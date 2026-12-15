import { useMemo } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../../lib/api-client';
import { toFriendlyErrorMessage } from '../../../lib/friendly-error';
import { useLockedMutation, wrapMutationWithLock } from '../../../hooks/useSubmitLock';
import { describeSatResult } from '../../../shared/sat-download-feedback';
import { executeSatSoapDownloadWithSummary } from './satSoapHelpers';
import { getSatDownloadDesc, getSatTipoSolicitudLabel } from './satTipoLabels';
import { useEstadoDescargaSat, type UseSatSoapFielManagerParams } from './useEstadoDescargaSat';
export type { UseSatSoapFielManagerParams };
import { useAdjuntosSat } from './useAdjuntosSat';

export function useSatSoapFielManager(params: UseSatSoapFielManagerParams) {
  const datos = useEstadoDescargaSat(params);
  const {
    companyId, companyRfc, isDemoCompany,
    isReadOnlyClient, onDownloadSuccess, toast,
    queryClient, fielLock, verifyLock, cerInputRef, keyInputRef, latestCompanyIdRef,
    cerFileName, setCerFileName, keyFileName, setKeyFileName, cerBase64, setCerBase64,
    keyBase64, setKeyBase64, passphrase, setPassphrase, showChangeFiel, setShowChangeFiel,
    tipoSolicitud, setTipoSolicitud, fechaInicial, setFechaInicial, fechaFinal, setFechaFinal,
    modoEjecucion, setModoEjecucion, panelFeedback, setPanelFeedback, panelError,
    setPanelError, generatedTestFiles, setGeneratedTestFiles,
    fielStatus, satRequests,
    assertWritable, isRegimen605
  } = datos;
  const {
    handleCerSelect,
    handleKeySelect,
    handleFilesDrop
  } = useAdjuntosSat(datos);

  const verifyPendingMutation = useMutation({
    onMutate: () => ({ targetCompanyId: companyId }),
    mutationFn: async () => {
      const targetCompanyId = assertWritable();
      return { res: await apiClient.verifyPendingSatRequests(targetCompanyId), targetCompanyId };
    },
    onSuccess: ({ res, targetCompanyId }) => {
      invalidateAccountingQueries(queryClient, ['cfdis', 'sat-requests', 'dashboard', 'fiscal-workpaper'], targetCompanyId);
      if (targetCompanyId !== latestCompanyIdRef.current) return;
      if (res.ok === false) {
        const msg = res.message || 'No se pudo verificar la solicitud ante el SAT.';
        setPanelFeedback(null);
        setPanelError(msg);
        toast.error('Error al verificar con el SAT', msg);
        return;
      }
      if (res.partialCount || res.rejectedCount || (res.pendingCount && res.downloadedCount > 0)) {
        setPanelFeedback(null);
        setPanelError(res.message);
        toast.warning('Aviso del SAT', res.message);
        return;
      }
      setPanelError(null);
      const msg = res.message || 'Verificación completada sin solicitudes pendientes.';
      setPanelFeedback(msg);
      if (res.downloadedCount > 0) toast.success('Sincronización SAT Exitosa', msg);
      else toast.info(res.pendingCount ? 'SAT en Proceso' : 'Verificación SAT', msg);
    },
    onError: (err: Error, _vars, ctx) => {
      if (ctx?.targetCompanyId !== latestCompanyIdRef.current) return;
      const msg = toFriendlyErrorMessage(err, 'No se pudo verificar la solicitud ante el SAT.');
      setPanelError(msg);
      toast.error('Error SAT', msg);
    }
  });

  const saveFielMutation = useMutation({
    onMutate: () => ({ targetCompanyId: companyId }),
    mutationFn: async () => {
      const targetCompanyId = assertWritable();
      return { saved: await apiClient.saveFielCredentials({ companyId: targetCompanyId, cerBase64, keyBase64, passphrase }), targetCompanyId };
    },
    onSuccess: ({ saved, targetCompanyId }) => {
      void queryClient.invalidateQueries({ queryKey: ['fiel-status', targetCompanyId] });
      if (targetCompanyId !== latestCompanyIdRef.current) return;
      setPanelError(null);
      setShowChangeFiel(false);
      setPanelFeedback(`e.firma de ${saved.nombreTitular || saved.rfcTitular} guardada y validada correctamente (Serie ${saved.numeroSerieCertificado}). Ya puedes descargar comprobantes.`);
    },
    onError: (err: Error, _vars, ctx) => {
      if (ctx?.targetCompanyId !== latestCompanyIdRef.current) return;
      setPanelFeedback(null);
      setPanelError(toFriendlyErrorMessage(err, 'No se pudo guardar y validar tu e.firma.'));
    }
  });

  const generateTestFielMutation = useMutation({
    onMutate: () => ({ targetCompanyId: companyId }),
    mutationFn: async () => {
      const targetCompanyId = assertWritable();
      return { res: await apiClient.generateTestFiel(targetCompanyId, passphrase || 'Contpaq2026'), targetCompanyId };
    },
    onSuccess: ({ res, targetCompanyId }) => {
      void queryClient.invalidateQueries({ queryKey: ['fiel-status', targetCompanyId] });
      if (targetCompanyId !== latestCompanyIdRef.current) return;
      setPanelError(null);
      setShowChangeFiel(false);
      setGeneratedTestFiles(res.generatedFiles);
      setCerBase64(res.generatedFiles.cerBase64);
      setKeyBase64(res.generatedFiles.keyBase64);
      setPassphrase(res.generatedFiles.passphrase);
      setCerFileName(`${companyRfc}_efirma_sat.cer`);
      setKeyFileName(`${companyRfc}_efirma_sat.key`);
      setPanelFeedback(`Certificados Demo generados e instalados para ${res.status.rfcTitular}. Ya puedes realizar descargas.`);
    },
    onError: (err: Error, _vars, ctx) => {
      if (ctx?.targetCompanyId !== latestCompanyIdRef.current) return;
      setPanelFeedback(null);
      setPanelError(toFriendlyErrorMessage(err, 'No se pudo generar la e.firma de prueba.'));
    }
  });

  const soapDownloadMutation = useLockedMutation({
    onMutate: () => ({ targetCompanyId: companyId }),
    mutationFn: async () => {
      const targetCompanyId = assertWritable();
      const outcome = await executeSatSoapDownloadWithSummary({ companyId: targetCompanyId, tipoSolicitud, fechaInicial, fechaFinal, modoEjecucion, isDemoCompany });
      return { targetCompanyId, ...outcome };
    },
    onSuccess: (res) => {
      invalidateAccountingQueries(
        queryClient,
        ['cfdis', 'sat-requests', 'third-parties', 'dashboard', 'fiscal-workpaper'],
        res.targetCompanyId
      );
      if (res.targetCompanyId !== latestCompanyIdRef.current) return;
      if (res.partialError) {
        setPanelError(`Descarga parcial: ${res.partialError}`);
        toast.warning('Descarga SAT Parcial', res.partialError);
      } else {
        setPanelError(null);
      }
      const desc = getSatDownloadDesc(res.tipoDescarga, isRegimen605);
      const records = res.receivedRecord && res.emittedRecord
        ? [res.receivedRecord, res.emittedRecord]
        : [res.requestRecord];
      const msg = !isDemoCompany
        ? records.map(r => {
            const label = getSatTipoSolicitudLabel(r.tipoSolicitud, isRegimen605);
            const folio = r.idSolicitudSat ? ` (folio ${r.idSolicitudSat.slice(0, 8)})` : '';
            return `${label}${folio} · ${describeSatResult({ ...r, numeroCfdis: r.cfdisDescargados })}`;
          }).join(' ')
        : res.totalCount === 0
          ? `Sincronización SAT al día. No hay comprobantes nuevos de ${desc}.`
          : `Sincronización exitosa. ${res.totalCount} factura(s) de ${desc} integradas a la Bóveda.`;
      setPanelFeedback(msg);
      onDownloadSuccess?.(msg);
    },
    onError: (err: Error, _vars, ctx) => {
      if (ctx?.targetCompanyId !== latestCompanyIdRef.current) return;
      setPanelFeedback(null);
      setPanelError(toFriendlyErrorMessage(err, 'No se pudo iniciar la descarga masiva del SAT.'));
    }
  });

  const handleVerifyPending = () => {
    if (isReadOnlyClient) return;
    void verifyLock.runLocked(() => {
      toast.info('Consultando al SAT...', 'Verificando estatus de empaquetado de comprobantes oficiales...');
      return verifyPendingMutation.mutateAsync().catch(() => undefined);
    });
  };

  const lockedVerifyPendingMutation = useMemo(
    () => wrapMutationWithLock(verifyPendingMutation, verifyLock),
    [verifyPendingMutation, verifyLock]
  );
  const lockedSaveFielMutation = useMemo(
    () => wrapMutationWithLock(saveFielMutation, fielLock),
    [saveFielMutation, fielLock]
  );
  const lockedGenerateTestFielMutation = useMemo(
    () => wrapMutationWithLock(generateTestFielMutation, fielLock),
    [generateTestFielMutation, fielLock]
  );

  return {
    cerInputRef, keyInputRef, cerFileName, keyFileName, cerBase64, keyBase64,
    passphrase, setPassphrase, showChangeFiel, setShowChangeFiel,
    tipoSolicitud, setTipoSolicitud, fechaInicial, setFechaInicial,
    fechaFinal, setFechaFinal, modoEjecucion, setModoEjecucion,
    panelFeedback, setPanelFeedback, panelError, setPanelError,
    generatedTestFiles, fielStatus, hasCredentials: Boolean(fielStatus?.hasCredentials),
    satRequests,
    verifyPendingMutation: lockedVerifyPendingMutation,
    saveFielMutation: lockedSaveFielMutation,
    generateTestFielMutation: lockedGenerateTestFielMutation,
    soapDownloadMutation,
    handleCerSelect, handleKeySelect, handleFilesDrop, handleVerifyPending
  };
}
