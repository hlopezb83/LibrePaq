import { useRef, useState, type DragEvent, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  FileCode2,
  KeyRound,
  Save,
  Upload,
  X
} from 'lucide-react';
import { AlertBanner, Button, FormField, IconButton, Input, SectionCard } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import type { Company, FielCredentialStatus } from '../../shared/types';
import { AjustesEfirmaStatusCard } from './AjustesEfirmaStatusCard';
import { AjustesSoapHistoryCard, type SoapHistoryItem } from './AjustesSoapHistoryCard';

function makeFielDropHandlers(
  ext: '.cer' | '.key',
  isReadOnly: boolean,
  onSelect: (file: File | null) => void,
  onInvalidExt: (expectedExt: '.cer' | '.key', fileName: string) => void,
  onDragChange: (target: '.cer' | '.key' | null) => void
) {
  return {
    onDragEnter: (e: DragEvent<HTMLLabelElement>) => {
      if (isReadOnly) return;
      e.preventDefault();
      onDragChange(ext);
    },
    onDragOver: (e: DragEvent<HTMLLabelElement>) => {
      if (isReadOnly) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      onDragChange(ext);
    },
    onDragLeave: (e: DragEvent<HTMLLabelElement>) => {
      if (isReadOnly) return;
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        onDragChange(null);
      }
    },
    onDrop: (e: DragEvent<HTMLLabelElement>) => {
      if (isReadOnly) return;
      e.preventDefault();
      onDragChange(null);
      const dropped = e.dataTransfer.files?.[0];
      if (!dropped) return;
      if (dropped.name.toLowerCase().endsWith(ext)) onSelect(dropped);
      else onInvalidExt(ext, dropped.name);
    }
  };
}

function getDropzoneClass(isReadOnly: boolean, hasFile: boolean, isDraggingOver = false): string {
  const base =
    'relative border-2 border-dashed rounded-xl p-3.5 text-center flex flex-col items-center justify-center gap-1 transition focus-within:outline-2 focus-within:outline-blue-700 focus-within:outline-offset-2 focus-within:border-blue-600';
  if (isReadOnly) return `${base} border-slate-200 bg-slate-100 text-slate-600 cursor-not-allowed opacity-70`;
  if (isDraggingOver) return `${base} border-blue-600 bg-blue-50/70 ring-2 ring-blue-500/30 text-blue-950 cursor-copy`;
  if (hasFile) return `${base} border-emerald-300 bg-emerald-50/40 text-emerald-900 cursor-pointer`;
  return `${base} border-slate-300 hover:border-blue-500 bg-slate-50 hover:bg-blue-50/30 cursor-pointer`;
}

export interface AjustesEfirmaTabProps {
  activeCompany: Company;
  fielStatus?: FielCredentialStatus | null;
  isLoadingFiel?: boolean;
  isErrorFiel?: boolean;
  refetchFiel?: () => void;
  soapRequests?: SoapHistoryItem[];
  isUploadingFiel: boolean;
  handleGenerateTestFiel: () => void;
  handleUploadFiel: (e: FormEvent) => void;
  cerFile: File | null;
  setCerFile: (f: File | null) => void;
  keyFile: File | null;
  setKeyFile: (f: File | null) => void;
  fielPass: string;
  setFielPass: (p: string) => void;
  showFielPass: boolean;
  setShowFielPass: (s: boolean) => void;
  isReadOnly?: boolean;
}

export function AjustesEfirmaTab({
  activeCompany,
  fielStatus,
  isLoadingFiel = false,
  isErrorFiel = false,
  refetchFiel,
  soapRequests,
  isUploadingFiel,
  handleGenerateTestFiel,
  handleUploadFiel,
  cerFile,
  setCerFile,
  keyFile,
  setKeyFile,
  fielPass,
  setFielPass,
  showFielPass,
  setShowFielPass,
  isReadOnly = false
}: AjustesEfirmaTabProps) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const cerInputRef = useRef<HTMLInputElement>(null);
  const keyInputRef = useRef<HTMLInputElement>(null);
  const [dragTarget, setDragTarget] = useState<'.cer' | '.key' | null>(null);
  const effectiveRefetchFiel =
    refetchFiel ?? (() => void queryClient.invalidateQueries({ queryKey: ['fiel-status', activeCompany.id] }));
  const hasIncompletePair = Boolean(cerFile) !== Boolean(keyFile);
  const handleInvalidExt = (expectedExt: '.cer' | '.key', fileName: string) => {
    toast.warning(`Archivo inválido (${fileName}). Arrastra o selecciona un archivo con extensión ${expectedExt}.`);
  };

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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="relative">
                <label
                  htmlFor="efirma-cer-input"
                  title={isReadOnly ? 'Modo solo lectura: no puedes cargar archivos .cer' : 'Haz clic o arrastra tu archivo .cer'}
                  {...makeFielDropHandlers('.cer', Boolean(isReadOnly), setCerFile, handleInvalidExt, setDragTarget)}
                  className={getDropzoneClass(Boolean(isReadOnly), Boolean(cerFile), dragTarget === '.cer')}
                >
                  <span className="text-xs font-bold text-slate-700 block mb-1">Certificado Público SAT (.cer) *</span>
                  <input
                    ref={cerInputRef}
                    id="efirma-cer-input"
                    name="cerFile"
                    type="file"
                    accept=".cer"
                    disabled={isReadOnly}
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      if (f && !f.name.toLowerCase().endsWith('.cer')) {
                        handleInvalidExt('.cer', f.name);
                        e.target.value = '';
                        return;
                      }
                      setCerFile(f);
                    }}
                    className="sr-only"
                  />
                  <FileCode2 className={`w-5 h-5 ${cerFile ? 'text-emerald-600' : 'text-slate-600'}`} aria-hidden="true" />
                  <span className="text-xs font-bold truncate max-w-full">
                    {cerFile ? cerFile.name : fielStatus?.hasCredentials ? 'Archivo .cer registrado (clic o arrastra)' : 'Seleccionar o arrastrar .cer'}
                  </span>
                  <span className="text-[11px] text-slate-600">
                    {cerFile ? 'Certificado SAT listo para subir' : fielStatus?.hasCredentials ? `Serie ${fielStatus.numeroSerieCertificado || 'SAT'}` : 'Certificado público emitido por el SAT'}
                  </span>
                </label>
                {cerFile && !isReadOnly && (
                  <IconButton
                    size="sm"
                    variant="ghost"
                    ariaLabel="Quitar archivo .cer seleccionado"
                    title="Quitar archivo .cer seleccionado"
                    onClick={() => { setCerFile(null); if (cerInputRef.current) cerInputRef.current.value = ''; }}
                    className="absolute top-2 right-2 text-slate-600 hover:text-red-700 hover:bg-red-50"
                    icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
                  />
                )}
              </div>

              <div className="relative">
                <label
                  htmlFor="efirma-key-input"
                  title={isReadOnly ? 'Modo solo lectura: no puedes cargar archivos .key' : 'Haz clic o arrastra tu archivo .key'}
                  {...makeFielDropHandlers('.key', Boolean(isReadOnly), setKeyFile, handleInvalidExt, setDragTarget)}
                  className={getDropzoneClass(Boolean(isReadOnly), Boolean(keyFile), dragTarget === '.key')}
                >
                  <span className="text-xs font-bold text-slate-700 block mb-1">Clave Privada (.key) *</span>
                  <input
                    ref={keyInputRef}
                    id="efirma-key-input"
                    name="keyFile"
                    type="file"
                    accept=".key"
                    disabled={isReadOnly}
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      if (f && !f.name.toLowerCase().endsWith('.key')) {
                        handleInvalidExt('.key', f.name);
                        e.target.value = '';
                        return;
                      }
                      setKeyFile(f);
                    }}
                    className="sr-only"
                  />
                  <KeyRound className={`w-5 h-5 ${keyFile || fielStatus?.hasCredentials ? 'text-emerald-600' : 'text-slate-600'}`} aria-hidden="true" />
                  <span className="text-xs font-bold truncate max-w-full">
                    {keyFile ? keyFile.name : fielStatus?.hasCredentials ? 'Archivo .key registrado (clic o arrastra)' : 'Seleccionar o arrastrar .key'}
                  </span>
                  <span className="text-[11px] text-slate-600">
                    {keyFile
                      ? 'Llave privada lista para subir'
                      : fielStatus?.hasCredentials
                        ? (fielStatus.hasPrivateKey ? 'Llave privada descifrada y autorizada' : 'Llave registrada · requiere contraseña')
                        : 'Llave privada cifrada del contribuyente'}
                  </span>
                </label>
                {keyFile && !isReadOnly && (
                  <IconButton
                    size="sm"
                    variant="ghost"
                    ariaLabel="Quitar archivo .key seleccionado"
                    title="Quitar archivo .key seleccionado"
                    onClick={() => { setKeyFile(null); if (keyInputRef.current) keyInputRef.current.value = ''; }}
                    className="absolute top-2 right-2 text-slate-600 hover:text-red-700 hover:bg-red-50"
                    icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
                  />
                )}
              </div>

              <FormField htmlFor="efirma-fiel-pass" label="Contraseña de la Clave Privada" required className="sm:col-span-2">
                <Input
                  id="efirma-fiel-pass"
                  name="fielPassword"
                  type={showFielPass ? 'text' : 'password'}
                  autoComplete="new-password"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-describedby="efirma-pass-status"
                  disabled={isReadOnly}
                  value={fielPass}
                  onChange={(e) => setFielPass(e.target.value)}
                  placeholder="Ingresa la contraseña de tu e.firma"
                  className="pr-20 font-mono"
                  rightAddonInteractive
                  rightAddon={
                    <button
                      type="button"
                      aria-pressed={showFielPass}
                      aria-label={showFielPass ? 'Ocultar contraseña de clave privada' : 'Mostrar contraseña de clave privada'}
                      onClick={() => setShowFielPass(!showFielPass)}
                      className="erp-touch-target px-2 py-1 rounded text-[11px] text-slate-600 hover:text-slate-900 font-semibold cursor-pointer transition-[color,transform] duration-150 active:scale-[0.97] touch-manipulation"
                    >
                      {showFielPass ? 'Ocultar' : 'Mostrar'}
                    </button>
                  }
                />
              </FormField>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
              <div id="efirma-pass-status" role="status" aria-live="polite" className="min-w-0">
                {fielStatus?.hasCredentials && !fielStatus?.hasPrivateKey ? (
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
