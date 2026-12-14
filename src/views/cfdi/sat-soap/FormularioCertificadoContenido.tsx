import { AlertTriangle, Download, Sparkles } from 'lucide-react';
import { AlertBanner, Button, StatusBadge } from '../../../components/ui';
import { SatFielDropzone } from './SatFielDropzone';
import { SatFielSecuritySeals } from './SatFielSecuritySeals';
import { triggerDownloadBase64File } from './satSoapHelpers';
import type { useFormularioCertificado } from './SatFielCredentialsCard';
import { AccionesCertificado } from './AccionesCertificado';

export function FormularioCertificadoContenido(estado: ReturnType<typeof useFormularioCertificado>) {
  const {
    companyRfc, fielStatus, cerInputRef, keyInputRef, cerFileName, keyFileName, cerBase64,
    keyBase64, handleCerSelect, handleKeySelect, onFilesSelected, generateTestFielMutation,
    saveFielMutation, generatedTestFiles, isDemoCompany, isReadOnlyClient, onCancelChangeFiel,
    parsedCerInfo, fallbackFilesSelected, isRfcMatch, daysToExpire, isExpiringSoon,
    showCertWarning, isSubmitDisabled
  } = estado;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!isSubmitDisabled) saveFielMutation.mutate();
      }}
      className="w-full p-4 sm:p-5 rounded-2xl bg-slate-50 border border-slate-300/80 space-y-4 shadow-2xs"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            {fielStatus?.hasCredentials
              ? 'Actualizar archivos de tu e.firma (.cer y .key)'
              : '1. Conecta la e.firma de tu Empresa (.cer y .key)'}
          </h4>
          <p className="text-[11px] text-slate-600 mt-0.5">
            {fielStatus?.hasCredentials
              ? 'Carga los nuevos archivos si renovaste tu certificado ante el SAT.'
              : 'Carga tus archivos oficiales emitidos por el SAT y escribe tu contraseña para autorizar descargas.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isDemoCompany && (
            <Button
              variant="secondary"
              size="sm"
              loading={generateTestFielMutation.isPending}
              disabled={generateTestFielMutation.isPending || isReadOnlyClient}
              title={
                isReadOnlyClient
                  ? 'Modo solo lectura: generación de e.firma demo deshabilitada'
                  : generateTestFielMutation.isPending
                  ? 'Generando certificados demo...'
                  : 'Generar certificado digital (.cer) y llave .key de prueba para simulador'
              }
              onClick={() => generateTestFielMutation.mutate()}
              leftIcon={<Sparkles className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />}
            >
              {generateTestFielMutation.isPending ? 'Generando...' : 'Generar .cer/.key Demo'}
            </Button>
          )}

          {onCancelChangeFiel && (
            <Button variant="secondary" size="sm" onClick={onCancelChangeFiel}>
              Cancelar
            </Button>
          )}
        </div>
      </div>

      {fielStatus?.hasCredentials && (
        <div className="p-3 rounded-xl bg-white border border-emerald-200 space-y-1 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-slate-800">{fielStatus.nombreTitular}</span>
            <StatusBadge tone="emerald" shape="tag">
              RFC: {fielStatus.rfcTitular}
            </StatusBadge>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 font-mono pt-0.5">
            <div>Serie: {fielStatus.numeroSerieCertificado}</div>
            <div>Válida hasta: {fielStatus.validTo?.slice(0, 10)}</div>
          </div>
        </div>
      )}

      {/* Hidden file inputs for individual triggers */}
      <input
        ref={cerInputRef}
        type="file"
        disabled={isReadOnlyClient}
        accept=".cer,.crt,.pem"
        onChange={handleCerSelect}
        tabIndex={-1}
        aria-label="Seleccionar certificado digital (.cer) de e.firma"
        className="sr-only"
      />
      <input
        ref={keyInputRef}
        type="file"
        disabled={isReadOnlyClient}
        accept=".key,.der,.pem"
        onChange={handleKeySelect}
        tabIndex={-1}
        aria-label="Seleccionar clave privada e.firma (.key)"
        className="sr-only"
      />

      {/* Smart Drag & Drop Zone Unificada */}
      <SatFielDropzone
        cerFileName={cerFileName}
        keyFileName={keyFileName}
        hasCer={Boolean(cerBase64)}
        hasKey={Boolean(keyBase64)}
        onFilesSelected={onFilesSelected || fallbackFilesSelected}
        cerInputRef={cerInputRef}
        keyInputRef={keyInputRef}
        parsedCerInfo={parsedCerInfo}
        companyRfc={companyRfc}
        isReadOnlyClient={isReadOnlyClient}
      />

      {showCertWarning && parsedCerInfo && (
        <AlertBanner
          tone={(companyRfc && !isRfcMatch) || parsedCerInfo.isExpired ? 'danger' : 'warning'}
          icon={<AlertTriangle className="w-4 h-4" aria-hidden="true" />}
        >
          <div className="space-y-0.5">
            {companyRfc && !isRfcMatch && (
              <p className="font-bold">
                El RFC del certificado ({parsedCerInfo.rfcTitular}) no coincide con el RFC de la
                empresa ({companyRfc}). El SAT rechazará la solicitud con código 5001.
              </p>
            )}
            {parsedCerInfo.isExpired && (
              <p className="font-bold">
                Este certificado venció el {parsedCerInfo.validTo.slice(0, 10)}. Renueva tu e.firma
                ante el SAT antes de continuar.
              </p>
            )}
            {!parsedCerInfo.isExpired && isExpiringSoon && (
              <p className="font-semibold">
                Aviso de vigencia: tu certificado vence pronto ({parsedCerInfo.validTo.slice(0, 10)}
                , en {daysToExpire} día(s)).
              </p>
            )}
          </div>
        </AlertBanner>
      )}

      {/* Input de Contraseña con toggle de visibilidad */}
      <AccionesCertificado estado={estado} />

      {/* Sellos de Seguridad Bancaria y Cifrado */}
      <SatFielSecuritySeals />

      {isDemoCompany && generatedTestFiles && (
        <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
          <span>Descargar tus archivos de prueba generados:</span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                triggerDownloadBase64File(
                  `${companyRfc}_efirma.cer`,
                  generatedTestFiles.cerBase64
                )
              }
              leftIcon={<Download className="w-3 h-3 text-blue-700" aria-hidden="true" />}
              className="font-mono"
            >
              {companyRfc}.cer
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                triggerDownloadBase64File(
                  `${companyRfc}_efirma.key`,
                  generatedTestFiles.keyBase64
                )
              }
              leftIcon={<Download className="w-3 h-3 text-blue-700" aria-hidden="true" />}
              className="font-mono"
            >
              {companyRfc}.key
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}
