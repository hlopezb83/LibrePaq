import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useOptionalCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';

export function useAjustesEfirma(activeCompanyId: string | null) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const companyCtx = useOptionalCompany();
  const isReadOnlyClient = Boolean(companyCtx?.isReadOnlyClient);

  const { data: fielStatus, isLoading: isLoadingFiel, isError: isErrorFiel, refetch: refetchFiel } = useQuery({
    queryKey: ['fiel-status', activeCompanyId],
    queryFn: () => (activeCompanyId ? apiClient.getFielStatus(activeCompanyId) : null),
    enabled: Boolean(activeCompanyId) && !isReadOnlyClient
  });

  const { data: soapRequests } = useQuery({
    queryKey: ['sat-requests', activeCompanyId],
    queryFn: () => (activeCompanyId ? apiClient.getSatDownloadRequests(activeCompanyId) : []),
    enabled: Boolean(activeCompanyId) && !isReadOnlyClient
  });

  const [cerFile, setCerFile] = useState<File | null>(null);
  const [keyFile, setKeyFile] = useState<File | null>(null);
  const [fielPass, setFielPass] = useState('');
  const [showFielPass, setShowFielPass] = useState(false);
  const [isUploadingFiel, setIsUploadingFiel] = useState(false);
  const fielLock = useSubmitLock();

  useEffect(() => {
    setCerFile(null);
    setKeyFile(null);
    setFielPass('');
    setShowFielPass(false);
  }, [activeCompanyId]);

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = (reader.result as string) || '';
        const b64 = res.includes(',') ? res.split(',')[1] : res;
        resolve(b64 || '');
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

  const handleUploadFiel = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeCompanyId || isReadOnlyClient) return;

    if (!fielPass || fielPass.trim().length === 0) {
      toast.warning('Contraseña requerida', 'Ingresa la contraseña de la e.firma.');
      return;
    }

    const hasStoredCredentials = Boolean(fielStatus?.hasCredentials);
    if ((cerFile && !keyFile) || (!cerFile && keyFile)) {
      toast.warning(
        'Falta un archivo de e.firma',
        'Selecciona ambos archivos: el certificado .cer y la clave privada .key.'
      );
      return;
    }
    if (!hasStoredCredentials && (!cerFile || !keyFile)) {
      toast.warning('Archivos de e.firma requeridos', 'Selecciona el archivo .cer y el archivo .key.');
      return;
    }

    await fielLock.runLocked(async () => {
      try {
        setIsUploadingFiel(true);
        let cerBase64: string | undefined;
        let keyBase64: string | undefined;

        if (cerFile && keyFile) {
          const [c64, k64] = await Promise.all([
            readFileAsBase64(cerFile),
            readFileAsBase64(keyFile)
          ]);
          cerBase64 = c64;
          keyBase64 = k64;
        }

        const res = await apiClient.saveFielCredentials({
          companyId: activeCompanyId,
          cerBase64,
          keyBase64,
          passphrase: fielPass.trim()
        });

        toast.success(
          `e.firma autorizada exitosamente: ${res.nombreTitular || res.rfcTitular} (Serie ${res.numeroSerieCertificado}). Conexión al SAT activa.`
        );
        setCerFile(null);
        setKeyFile(null);
        setFielPass('');
        void queryClient.invalidateQueries({ queryKey: ['fiel-status'] });
        void queryClient.invalidateQueries({ queryKey: ['sat-requests'] });
        void refetchFiel();
      } catch (err: unknown) {
        toast.error(toFriendlyErrorMessage(err, 'No se pudo guardar la e.firma.'));
      } finally {
        setIsUploadingFiel(false);
      }
    });
  };

  const handleGenerateTestFiel = async () => {
    if (!activeCompanyId || isReadOnlyClient) return;
    await fielLock.runLocked(async () => {
      try {
        setIsUploadingFiel(true);
        const res = await apiClient.generateTestFiel(activeCompanyId, 'Contpaq2026');
        toast.success(
          `Certificado criptográfico de prueba generado: ${res.status.nombreTitular} (Serie ${res.status.numeroSerieCertificado})`
        );
        void queryClient.invalidateQueries({ queryKey: ['fiel-status'] });
        void refetchFiel();
      } catch (err: unknown) {
        toast.error(toFriendlyErrorMessage(err, 'No se pudo generar el certificado de prueba.'));
      } finally {
        setIsUploadingFiel(false);
      }
    });
  };

  return {
    fielStatus,
    isLoadingFiel,
    isErrorFiel,
    refetchFiel,
    soapRequests,
    cerFile,
    setCerFile,
    keyFile,
    setKeyFile,
    fielPass,
    setFielPass,
    showFielPass,
    setShowFielPass,
    isUploadingFiel,
    handleUploadFiel,
    handleGenerateTestFiel
  };
}
