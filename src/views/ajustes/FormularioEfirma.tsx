import { Save, Upload } from 'lucide-react';
import { SatFielSecuritySeals } from '../../components/fiel/SatFielSecuritySeals';
import { AlertBanner, Button, SectionCard } from '../../components/ui';
import { AjustesEfirmaStatusCard } from './AjustesEfirmaStatusCard';
import { AjustesSoapHistoryCard } from './AjustesSoapHistoryCard';
import type { useFormularioEfirma } from './AjustesEfirmaTab';
import { CargaCertificados } from './CargaCertificados';

export function FormularioEfirma(estado: ReturnType<typeof useFormularioEfirma>) {
  const {
    activeCompany, fielStatus, isLoadingFiel, isErrorFiel, soapRequests, isUploadingFiel,
    handleGenerateTestFiel, handleUploadFiel, cerFile, keyFile, fielPass, isReadOnly,
    effectiveRefetchFiel, hasIncompletePair
  } = estado;

  return (
    <section className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <AjustesEfirmaStatusCard
          activeCompany={activeCompany}
          fielStatus={fielStatus}
          isLoadingFiel={isLoadingFiel}
          isErrorFiel={isErrorFiel}
          refetchFiel={effectiveRefetchFiel}
          isUploadingFiel={isUploadingFiel}
          isReadOnly={Boolean(isReadOnly)}
          handleGenerateTestFiel={handleGenerateTestFiel}
        />

        {/* Formulario de Carga de e.firma */}
        <div className="lg:col-span-2 space-y-4">
          <SectionCard as="div" bodyClassName="mt-0!">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!isReadOnly) handleUploadFiel(e);
              }}
              className="space-y-4"
            >
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Upload className="w-4 h-4 text-blue-700" aria-hidden="true" />
                Actualizar Certificado Digital del SAT (.cer y .key)
              </h2>
              <p className="text-xs text-slate-600">
                Tus archivos se protegen desde tu navegador antes de enviarse y nunca se comparten con terceros.
              </p>
            </div>

            {isReadOnly && (
              <AlertBanner tone="info">
                Modo solo consulta: la carga o autorización de archivos e.firma (.cer y .key) está deshabilitada.
              </AlertBanner>
            )}

            <CargaCertificados estado={estado} />

            <SatFielSecuritySeals />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
              <div id="efirma-pass-status" role="status" aria-live="polite" className="min-w-0">
                {hasIncompletePair ? (
                  <span className="text-[11px] text-amber-800 font-semibold">
                    Selecciona ambos archivos (.cer y .key) para actualizar tu e.firma
                  </span>
                ) : fielStatus?.hasCredentials && !fielStatus?.hasPrivateKey ? (
                  <span className="text-xs text-blue-700 font-medium">
                    Tus archivos ya están cargados. Ingresa tu contraseña para autorizar la descarga del SAT.
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-600">
                    {!fielStatus?.hasCredentials && (!cerFile || !keyFile)
                      ? 'Selecciona tus archivos .cer y .key del SAT'
                      : !fielPass
                        ? 'Ingresa la contraseña de tu e.firma para validar'
                        : 'Credenciales listas para cifrar y validar'}
                  </span>
                )}
              </div>
              <Button
                type="submit"
                variant="primary"
                disabled={isReadOnly || isUploadingFiel || !fielPass || hasIncompletePair || (!fielStatus?.hasCredentials && (!cerFile || !keyFile))}
                loading={isUploadingFiel}
                title={
                  isReadOnly
                    ? 'Solo un Contador o Socio puede modificar la e.firma'
                    : hasIncompletePair
                      ? 'Selecciona ambos archivos: .cer y .key'
                      : !fielStatus?.hasCredentials && (!cerFile || !keyFile)
                        ? 'Selecciona primero los archivos .cer y .key de tu e.firma SAT'
                        : !fielPass
                          ? 'Ingresa la contraseña de tu clave privada .key'
                          : 'Cifrar y validar credenciales SAT'
                }
                leftIcon={<Save className="w-4 h-4" aria-hidden="true" />}
              >
                {isUploadingFiel
                  ? 'Validando con SAT...'
                  : !cerFile && !keyFile && fielStatus?.hasCredentials
                    ? 'Autorizar Llave y Conectar SAT'
                    : 'Guardar y Validar e.firma'}
              </Button>
            </div>
            </form>
          </SectionCard>

          {/* Historial de Solicitudes SOAP Recientes */}
          <AjustesSoapHistoryCard
            companyRfc={activeCompany.rfc}
            soapRequests={soapRequests}
          />
        </div>
      </div>
    </section>
  );
}
