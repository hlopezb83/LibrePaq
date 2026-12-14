import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileCode2, KeyRound } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import type { Company, FielCredentialStatus } from '../../shared/types';
import { type SoapHistoryItem } from './AjustesSoapHistoryCard';
import { FormularioEfirma } from './FormularioEfirma';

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

export function useFormularioEfirma({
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
  const dropzoneFields = [
    {
      ext: '.cer' as const,
      id: 'efirma-cer-input',
      name: 'cerFile',
      hintId: 'efirma-cer-hint',
      label: 'Certificado Público SAT (.cer) *',
      file: cerFile,
      onSelect: setCerFile,
      inputRef: cerInputRef,
      iconClass: cerFile ? 'text-emerald-600' : 'text-slate-600',
      Icon: FileCode2,
      fileNameLabel: cerFile ? cerFile.name : fielStatus?.hasCredentials ? 'Archivo .cer registrado (clic o arrastra)' : 'Seleccionar o arrastrar .cer',
      hintText: cerFile
        ? 'Certificado SAT listo para subir'
        : hasIncompletePair && keyFile
          ? 'Falta seleccionar el certificado .cer'
          : fielStatus?.hasCredentials
            ? `Serie ${fielStatus.numeroSerieCertificado || 'SAT'}`
            : 'Certificado público emitido por el SAT',
      onClear: () => { setCerFile(null); if (cerInputRef.current) { cerInputRef.current.value = ''; cerInputRef.current.focus(); } }
    },
    {
      ext: '.key' as const,
      id: 'efirma-key-input',
      name: 'keyFile',
      hintId: 'efirma-key-hint',
      label: 'Clave Privada (.key) *',
      file: keyFile,
      onSelect: setKeyFile,
      inputRef: keyInputRef,
      iconClass: keyFile || fielStatus?.hasCredentials ? 'text-emerald-600' : 'text-slate-600',
      Icon: KeyRound,
      fileNameLabel: keyFile ? keyFile.name : fielStatus?.hasCredentials ? 'Archivo .key registrado (clic o arrastra)' : 'Seleccionar o arrastrar .key',
      hintText: keyFile
        ? 'Llave privada lista para subir'
        : hasIncompletePair && cerFile
          ? 'Falta seleccionar la clave privada .key'
          : fielStatus?.hasCredentials
            ? (fielStatus.hasPrivateKey ? 'Llave privada descifrada y autorizada' : 'Llave registrada · requiere contraseña')
            : 'Llave privada cifrada del contribuyente',
      onClear: () => { setKeyFile(null); if (keyInputRef.current) { keyInputRef.current.value = ''; keyInputRef.current.focus(); } }
    }
  ];

  return {
    activeCompany, fielStatus, isLoadingFiel, isErrorFiel, soapRequests, isUploadingFiel,
    handleGenerateTestFiel, handleUploadFiel, cerFile, keyFile, fielPass, setFielPass,
    showFielPass, setShowFielPass, isReadOnly, dragTarget, setDragTarget,
    effectiveRefetchFiel, hasIncompletePair, handleInvalidExt, dropzoneFields
  };
}

export function AjustesEfirmaTab(props: AjustesEfirmaTabProps) {
  const estado = useFormularioEfirma(props);
  return <FormularioEfirma {...estado} />;
}
