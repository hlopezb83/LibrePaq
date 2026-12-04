import { useEffect } from 'react';
import { AlertCircle, CheckCircle2, FileKey2, KeyRound, ShieldCheck } from 'lucide-react';
import { AlertBanner, Button, SectionCard, StatusBadge } from '../../../components/ui';
import { useOptionalCompany } from '../../../context/CompanyContext';
import type { BatchPolizaGroupingMode } from '../../../shared/engine/auto-poliza-types';
import { SatFielCredentialsCard } from './SatFielCredentialsCard';
import { SatSoapDownloadCard } from './SatSoapDownloadCard';
import { useSatSoapFielManager } from './useSatSoapFielManager';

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

export function SatSoapFielPanel({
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

  return (
    <SectionCard
      headingLevel="h3"
      icon={<FileKey2 className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title="Descarga Masiva de Facturas SAT con e.firma (CFDI 4.0)"
      badge={<StatusBadge tone="emerald">Conexión Oficial SAT</StatusBadge>}
      subtitle={
        hasCredentials
          ? 'Sincroniza y descarga automáticamente todas las facturas del periodo directamente del SAT.'
          : 'Conecta los certificados de la empresa para descargar automáticamente todas las facturas del periodo directamente del SAT.'
      }
      headerClassName="pb-4 border-b border-slate-200"
      bodyClassName="space-y-4"
      actions={
        hasCredentials ? (
          <>
            {needsFielReauth ? (
              <StatusBadge
                tone="amber"
                icon={<KeyRound className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                e.firma requiere re-autorización
              </StatusBadge>
            ) : (
              <StatusBadge
                tone="emerald"
                icon={<ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                <span>e.firma Activa: {fielStatus?.nombreTitular || fielStatus?.rfcTitular}</span>
                <span className="text-[11px] font-mono">
                  (Vigente hasta {fielStatus?.validTo?.slice(0, 10)})
                </span>
              </StatusBadge>
            )}
            {!showChangeFiel && !isReadOnlyClient && canManageFiscal && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowChangeFiel(true)}
              >
                Cambiar e.firma
              </Button>
            )}
          </>
        ) : (
          <StatusBadge
            tone="amber"
            icon={<KeyRound className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Sin e.firma configurada
          </StatusBadge>
        )
      }
    >
        {panelFeedback && (
          <AlertBanner
            tone="success"
            icon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
            onDismiss={() => setPanelFeedback(null)}
            dismissLabel="Cerrar aviso"
          >
            {panelFeedback}
          </AlertBanner>
        )}

        {panelError && (
          <AlertBanner
            tone="danger"
            icon={<AlertCircle className="w-4 h-4" aria-hidden="true" />}
            onDismiss={() => setPanelError(null)}
            dismissLabel="Cerrar aviso"
          >
            {panelError}
          </AlertBanner>
        )}

        {/* Si no hay credenciales o el usuario eligió cambiar su e.firma, mostramos el formulario solo a roles con config fiscal */}
        {(!hasCredentials || showChangeFiel) && (
          canManageFiscal ? (
            <SatFielCredentialsCard
              companyRfc={companyRfc}
              fielStatus={fielStatus}
              cerInputRef={cerInputRef}
              keyInputRef={keyInputRef}
              cerFileName={cerFileName}
              keyFileName={keyFileName}
              passphrase={passphrase}
              setPassphrase={setPassphrase}
              cerBase64={cerBase64}
              keyBase64={keyBase64}
              handleCerSelect={handleCerSelect}
              handleKeySelect={handleKeySelect}
              onFilesSelected={handleFilesDrop}
              generateTestFielMutation={generateTestFielMutation}
              saveFielMutation={saveFielMutation}
              generatedTestFiles={generatedTestFiles}
              isDemoCompany={isDemoCompany}
              isReadOnlyClient={isReadOnlyClient}
              onCancelChangeFiel={hasCredentials ? () => setShowChangeFiel(false) : undefined}
            />
          ) : (
            <AlertBanner tone="info" icon={<FileKey2 className="w-4 h-4" aria-hidden="true" />}>
              La carga o actualización de certificados e.firma (.cer y .key) está restringida al Contador, Socio o Titular del Despacho.
            </AlertBanner>
          )
        )}

        {/* Tarjeta Ejecutiva de Descarga del SAT */}
        <SatSoapDownloadCard
          tipoSolicitud={tipoSolicitud}
          setTipoSolicitud={setTipoSolicitud}
          fechaInicial={fechaInicial}
          setFechaInicial={setFechaInicial}
          fechaFinal={fechaFinal}
          setFechaFinal={setFechaFinal}
          modoEjecucion={modoEjecucion}
          setModoEjecucion={setModoEjecucion}
          soapDownloadMutation={soapDownloadMutation}
          hasCredentials={hasCredentials}
          satRequests={satRequests}
          isDemoCompany={isDemoCompany}
          currentYear={currentYear}
          currentPeriod={currentPeriod}
          pendingCfdisCount={pendingCfdisCount}
          batchGroupingMode={batchGroupingMode}
          onBatchAutoPoliza={onBatchAutoPoliza}
          isBatchAutoPolizaPending={isBatchAutoPolizaPending}
          isPeriodLocked={isPeriodLocked}
          isReadOnlyClient={isReadOnlyClient}
          onVerifyPending={handleVerifyPending}
          isVerifyingPending={verifyPendingMutation.isPending}
        />
    </SectionCard>
  );
}
