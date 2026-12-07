import { KeyRound, Loader2, RefreshCw, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import { AlertBanner, Button, SectionCard } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { formatShortDate } from '../../lib/formatters';
import type { Company, FielCredentialStatus } from '../../shared/types';
import { AjustesEfirmaAutoSyncCard } from './AjustesEfirmaAutoSyncCard';

export interface AjustesEfirmaStatusCardProps {
  activeCompany: Company;
  fielStatus?: FielCredentialStatus | null;
  isLoadingFiel?: boolean;
  isErrorFiel?: boolean;
  refetchFiel?: () => void;
  isUploadingFiel: boolean;
  isReadOnly: boolean;
  handleGenerateTestFiel: () => void;
}

export function AjustesEfirmaStatusCard({
  activeCompany,
  fielStatus,
  isLoadingFiel = false,
  isErrorFiel = false,
  refetchFiel,
  isUploadingFiel,
  isReadOnly,
  handleGenerateTestFiel
}: AjustesEfirmaStatusCardProps) {
  const showLoading = isLoadingFiel && !fielStatus;
  const showError = isErrorFiel && !fielStatus;

  return (
    <div className="lg:col-span-1 space-y-4">
      <SectionCard as="div" bodyClassName="space-y-4">
        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-blue-700" aria-hidden="true" />
          Estado de la e.firma (FIEL)
        </h2>

        {showLoading ? (
          <AlertBanner
            tone="info"
            icon={<Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            title="Consultando estado de e.firma..."
          >
            <span className="block text-[11px]">
              Verificando certificados registrados para {activeCompany.rfc}.
            </span>
          </AlertBanner>
        ) : showError ? (
          <AlertBanner
            tone="danger"
            icon={<ShieldAlert className="w-4 h-4" aria-hidden="true" />}
            title="No se pudo consultar la e.firma"
            action={
              refetchFiel ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={refetchFiel}
                  leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Reintentar
                </Button>
              ) : undefined
            }
          >
            <span className="block text-[11px]">
              Verifica tu conexión o vuelve a cargar la vista para consultar las credenciales SAT.
            </span>
          </AlertBanner>
        ) : (
          <AlertBanner
            tone={
              fielStatus?.hasCredentials && !fielStatus.isExpired && fielStatus.hasPrivateKey
                ? 'success'
                : fielStatus?.hasCredentials && !fielStatus.isExpired
                  ? 'blue'
                  : fielStatus?.isExpired
                    ? 'danger'
                    : 'warning'
            }
            icon={
              fielStatus?.hasCredentials && !fielStatus.isExpired
                ? <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                : <ShieldAlert className="w-4 h-4" aria-hidden="true" />
            }
            title={
              fielStatus?.hasCredentials && !fielStatus.isExpired && fielStatus.hasPrivateKey
                ? 'e.firma Autorizada y Activa para SAT'
                : fielStatus?.hasCredentials && !fielStatus.isExpired
                  ? 'Certificado Cargado · Falta Contraseña'
                  : fielStatus?.isExpired
                    ? 'Certificado e.firma Expirado'
                    : 'Sin Credenciales e.firma'
            }
          >
            <span className="block text-[11px]">
              {fielStatus?.hasCredentials
                ? (fielStatus.hasPrivateKey
                    ? `Registrado y firmado digitalmente para ${fielStatus.nombreTitular || activeCompany.name}.`
                    : 'Archivos .cer y .key registrados. Ingresa tu contraseña abajo para activar la descarga del SAT.')
                : 'Carga los archivos .cer y .key para habilitar la descarga masiva directa del SAT.'}
            </span>
          </AlertBanner>
        )}

        {fielStatus?.hasCredentials && (
          <div className="space-y-2.5 text-xs text-slate-700 border-t border-slate-200 pt-3">
            <div>
              <span className="text-slate-600 block text-[11px] uppercase font-bold mb-1">RFC Titular</span>
              {fielStatus.rfcTitular ? (
                <CopyableChip
                  value={fielStatus.rfcTitular}
                  ariaLabel={`Copiar RFC titular ${fielStatus.rfcTitular}`}
                />
              ) : (
                <span className="font-mono text-slate-600">N/D</span>
              )}
            </div>
            <div>
              <span className="text-slate-600 block text-[11px] uppercase font-bold mb-1">No. de Serie</span>
              {fielStatus.numeroSerieCertificado ? (
                <CopyableChip
                  value={fielStatus.numeroSerieCertificado}
                  ariaLabel={`Copiar número de serie ${fielStatus.numeroSerieCertificado}`}
                />
              ) : (
                <span className="font-mono text-slate-600">N/D</span>
              )}
            </div>
            <div>
              <span className="text-slate-600 block text-[11px] uppercase font-bold">Vigencia</span>
              <span className="text-slate-800">
                Del {fielStatus.validFrom ? formatShortDate(fielStatus.validFrom) : 'N/A'} al {fielStatus.validTo ? formatShortDate(fielStatus.validTo) : 'N/A'}
              </span>
            </div>
            {fielStatus.sha1Fingerprint && (
              <div>
                <span className="text-slate-600 block text-[11px] uppercase font-bold">Huella del Certificado</span>
                <span className="font-mono text-[11px] text-slate-600 break-all">{fielStatus.sha1Fingerprint}</span>
              </div>
            )}
            {fielStatus.rfcTitular && activeCompany.rfc && fielStatus.rfcTitular !== activeCompany.rfc && (
              <AlertBanner tone="warning" title="Aviso de RFC Titular:">
                El certificado cargado pertenece a <strong>{fielStatus.rfcTitular}</strong>, distinto a la empresa activa (<strong>{activeCompany.rfc}</strong>).
              </AlertBanner>
            )}
          </div>
        )}

        {activeCompany.name.startsWith('[DEMO]') || activeCompany.rfc === 'CEJ2106158A0' || activeCompany.rfc === 'XAXX010101000' ? (
          <Button
            variant="secondary"
            className="w-full bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300"
            loading={isUploadingFiel}
            disabled={isUploadingFiel || isReadOnly}
            leftIcon={<Sparkles className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />}
            onClick={handleGenerateTestFiel}
          >
            Cargar e.firma de prueba (Solo Demo)
          </Button>
        ) : (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1">
            <span className="font-bold text-slate-800 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
              Empresa en Producción
            </span>
            <p>Carga los archivos oficiales emitidos por el SAT para conectar la descarga masiva con la e.firma de tu cliente.</p>
          </div>
        )}
      </SectionCard>

      {fielStatus?.hasCredentials && fielStatus.hasPrivateKey && !fielStatus.isExpired && (
        <AjustesEfirmaAutoSyncCard
          companyId={activeCompany.id}
          fielStatus={fielStatus}
          isDemoCompany={activeCompany.name.startsWith('[DEMO]') || activeCompany.rfc === 'CEJ2106158A0'}
          isReadOnly={isReadOnly}
        />
      )}
    </div>
  );
}
