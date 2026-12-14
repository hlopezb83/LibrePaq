import React, { useEffect, useState } from 'react';
import { parseSatCertificate, type ParsedCerInfo } from '../../../shared/sat-certificate-parser';
import type { FielCredentialStatus } from '../../../shared/types';
import { FormularioCertificadoContenido } from './FormularioCertificadoContenido';

interface SatFielCredentialsCardProps {
  companyRfc: string;
  fielStatus: FielCredentialStatus | null | undefined;
  cerInputRef: React.RefObject<HTMLInputElement | null>;
  keyInputRef: React.RefObject<HTMLInputElement | null>;
  cerFileName: string;
  keyFileName: string;
  passphrase: string;
  setPassphrase: (v: string) => void;
  cerBase64: string;
  keyBase64: string;
  handleCerSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
  handleKeySelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onFilesSelected?: (files: File[]) => Promise<void>;
  generateTestFielMutation: { isPending: boolean; mutate: () => void };
  saveFielMutation: { isPending: boolean; mutate: () => void };
  generatedTestFiles: {
    cerBase64: string;
    keyBase64: string;
    passphrase: string;
  } | null;
  isDemoCompany?: boolean;
  isReadOnlyClient?: boolean;
  onCancelChangeFiel?: () => void;
}

export function useFormularioCertificado({
  companyRfc,
  fielStatus,
  cerInputRef,
  keyInputRef,
  cerFileName,
  keyFileName,
  passphrase,
  setPassphrase,
  cerBase64,
  keyBase64,
  handleCerSelect,
  handleKeySelect,
  onFilesSelected,
  generateTestFielMutation,
  saveFielMutation,
  generatedTestFiles,
  isDemoCompany,
  isReadOnlyClient = false,
  onCancelChangeFiel
}: SatFielCredentialsCardProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [parsedCerInfo, setParsedCerInfo] = useState<ParsedCerInfo | null>(null);

  useEffect(() => {
    if (!cerBase64) {
      setParsedCerInfo(null);
      return;
    }
    void parseSatCertificate(cerBase64, companyRfc)
      .then((info) => setParsedCerInfo(info))
      .catch(() => setParsedCerInfo(null));
  }, [cerBase64, companyRfc]);

  const fallbackFilesSelected = async (files: File[]) => {
    if (onFilesSelected) {
      await onFilesSelected(files);
      return;
    }
    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.cer') || lower.endsWith('.crt')) {
        const dummyEvent = {
          target: { files: [file] }
        } as unknown as React.ChangeEvent<HTMLInputElement>;
        handleCerSelect(dummyEvent);
      } else if (lower.endsWith('.key') || lower.endsWith('.der')) {
        const dummyEvent = {
          target: { files: [file] }
        } as unknown as React.ChangeEvent<HTMLInputElement>;
        handleKeySelect(dummyEvent);
      }
    }
  };

  const isRfcMatch = Boolean(
    parsedCerInfo && companyRfc && parsedCerInfo.rfcTitular.toUpperCase() === companyRfc.toUpperCase()
  );
  const isCertMismatch = Boolean(parsedCerInfo && companyRfc && !isRfcMatch);
  const isCertExpired = Boolean(parsedCerInfo?.isExpired);
  const daysToExpire = parsedCerInfo?.validTo
    ? Math.ceil((new Date(parsedCerInfo.validTo).getTime() - Date.now()) / 86_400_000)
    : null;
  const isExpiringSoon = daysToExpire !== null && daysToExpire >= 0 && daysToExpire <= 30;
  const showCertWarning = Boolean(
    parsedCerInfo && (isCertMismatch || isCertExpired || isExpiringSoon)
  );
  const isSubmitDisabled =
    saveFielMutation.isPending || !cerBase64 || !keyBase64 || !passphrase || isReadOnlyClient || isCertExpired || isCertMismatch;

  const saveDisabledReason = isReadOnlyClient
    ? 'Modo solo lectura: no puedes guardar credenciales e.firma'
    : saveFielMutation.isPending
    ? 'Validando e.firma ante el SAT...'
    : !cerBase64
    ? 'Carga el certificado digital (.cer) primero'
    : !keyBase64
    ? 'Carga el archivo de clave privada (.key) primero'
    : isCertExpired
    ? 'El certificado (.cer) está vencido; renueva tu e.firma ante el SAT'
    : isCertMismatch
    ? 'El RFC del certificado (.cer) no coincide con el RFC de la empresa'
    : !passphrase
    ? 'Escribe la contraseña de tu clave privada (.key)'
    : undefined;

  return {
    companyRfc, fielStatus, cerInputRef, keyInputRef, cerFileName, keyFileName, passphrase,
    setPassphrase, cerBase64, keyBase64, handleCerSelect, handleKeySelect, onFilesSelected,
    generateTestFielMutation, saveFielMutation, generatedTestFiles, isDemoCompany,
    isReadOnlyClient, onCancelChangeFiel, showPassword, setShowPassword, parsedCerInfo,
    fallbackFilesSelected, isRfcMatch, daysToExpire, isExpiringSoon, showCertWarning,
    isSubmitDisabled, saveDisabledReason
  };
}

export function SatFielCredentialsCard(props: SatFielCredentialsCardProps) {
  const estado = useFormularioCertificado(props);
  return <FormularioCertificadoContenido {...estado} />;
}
