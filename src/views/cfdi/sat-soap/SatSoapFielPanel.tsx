import { useEffect } from 'react';
import { useOptionalCompany } from '../../../context/CompanyContext';
import type { BatchPolizaGroupingMode } from '../../../shared/engine/auto-poliza-types';
import { useSatSoapFielManager } from './useSatSoapFielManager';
import { PanelDescargaSatContenido } from './PanelDescargaSatContenido';

interface SatSoapFielPanelProps {
  companyId: string;
  companyRfc: string;
  defaultStartDate: string;
  defaultEndDate: string;
  onDownloadSuccess?: (message: string) => void;
  isDemoCompany?: boolean;
  currentYear?: number;
  currentPeriod?: number;
  pendingCfdisCount?: number;
  batchGroupingMode?: BatchPolizaGroupingMode;
  onBatchAutoPoliza?: () => void;
  isBatchAutoPolizaPending?: boolean;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  canManageFiscalConfig?: boolean;
  onSoapPendingChange?: (pending: boolean) => void;
}

export function usePanelDescargaSat({
  companyId,
  companyRfc,
  defaultStartDate,
  defaultEndDate,
  onDownloadSuccess,
  isDemoCompany,
  currentYear,
  currentPeriod,
  pendingCfdisCount,
  batchGroupingMode,
  onBatchAutoPoliza,
  isBatchAutoPolizaPending,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  canManageFiscalConfig: canManageFiscalConfigProp,
  onSoapPendingChange
}: SatSoapFielPanelProps) {
  const companyCtx = useOptionalCompany();
  const canManageFiscal = canManageFiscalConfigProp ?? (companyCtx ? companyCtx.canManageFiscalConfig : !isReadOnlyClient);
  const {
    cerInputRef,
    keyInputRef,
    cerFileName,
    keyFileName,
    cerBase64,
    keyBase64,
    passphrase,
    setPassphrase,
    showChangeFiel,
    setShowChangeFiel,
    tipoSolicitud,
    setTipoSolicitud,
    fechaInicial,
    setFechaInicial,
    fechaFinal,
    setFechaFinal,
    modoEjecucion,
    setModoEjecucion,
    panelFeedback,
    setPanelFeedback,
    panelError,
    setPanelError,
    generatedTestFiles,
    fielStatus,
    hasCredentials,
    satRequests,
    verifyPendingMutation,
    saveFielMutation,
    generateTestFielMutation,
    soapDownloadMutation,
    handleCerSelect,
    handleKeySelect,
    handleFilesDrop,
    handleVerifyPending
  } = useSatSoapFielManager({
    companyId,
    companyRfc,
    defaultStartDate,
    defaultEndDate,
    isDemoCompany,
    isReadOnlyClient,
    onDownloadSuccess
  });

  const needsFielReauth = Boolean(
    panelError && /requiere re-autorizaci[oó]n|FIEL_REAUTH_REQUIRED/i.test(panelError)
  );

  useEffect(() => {
    if (needsFielReauth && !isReadOnlyClient && canManageFiscal) {
      setShowChangeFiel(true);
    }
  }, [needsFielReauth, isReadOnlyClient, canManageFiscal, setShowChangeFiel]);

  useEffect(() => {
    onSoapPendingChange?.(soapDownloadMutation.isPending);
    return () => onSoapPendingChange?.(false);
  }, [soapDownloadMutation.isPending, onSoapPendingChange]);

  return {
    companyRfc, isDemoCompany, currentYear, currentPeriod, pendingCfdisCount,
    batchGroupingMode, onBatchAutoPoliza, isBatchAutoPolizaPending, isPeriodLocked,
    isReadOnlyClient, canManageFiscal, cerInputRef, keyInputRef, cerFileName, keyFileName,
    cerBase64, keyBase64, passphrase, setPassphrase, showChangeFiel, setShowChangeFiel,
    tipoSolicitud, setTipoSolicitud, fechaInicial, setFechaInicial, fechaFinal, setFechaFinal,
    modoEjecucion, setModoEjecucion, panelFeedback, setPanelFeedback, panelError,
    setPanelError, generatedTestFiles, fielStatus, hasCredentials, satRequests,
    verifyPendingMutation, saveFielMutation, generateTestFielMutation, soapDownloadMutation,
    handleCerSelect, handleKeySelect, handleFilesDrop, handleVerifyPending, needsFielReauth
  };
}

export function SatSoapFielPanel(props: SatSoapFielPanelProps) {
  const estado = usePanelDescargaSat(props);
  return <PanelDescargaSatContenido {...estado} />;
}
