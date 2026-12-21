import { readCompanyBackup, type BackupFileSelection } from '../../shared/backup-input';
import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { downloadBlobFile } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { getTodayLocalIso } from '../../shared/date-utils';
import { importCatalogoCsvFile } from '../../lib/services/catalogo-csv.service';
import type { Company, CompanyBackupBundle } from '../../shared/types';

export function useAjustesBackups(
  activeCompany: Company | null,
  activeCompanyId: string,
  options?: { isTabActive?: boolean }
) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const currentYear = activeCompany?.currentYear ?? 2026;
  const currentPeriod = activeCompany?.currentPeriod ?? 10;
  const isEnabled = Boolean(activeCompanyId && options?.isTabActive !== false);

  const metric = (key: string, name: 'accounts' | 'journals' | 'documents') => ({
    queryKey: [key, activeCompanyId, 'backup-count'],
    queryFn: () => apiClient.getWorkspaceCount(activeCompanyId, name, currentYear, currentPeriod),
    enabled: isEnabled
  });
  const accounts = useQuery(metric('accounts', 'accounts'));
  const journals = useQuery(metric('polizas', 'journals'));
  const documents = useQuery(metric('cfdis', 'documents'));
  const metrics = [accounts, journals, documents];
  const isLoadingMetrics = metrics.some(m => m.isLoading);
  const isErrorMetrics = metrics.some(m => m.isError);
  const refetchMetrics = () => { for (const m of metrics) void m.refetch(); };

  const [isExportingBackup, setIsExportingBackup] = useState(false);
  const [isRestoringBackup, setIsRestoringBackup] = useState(false);
  const [isImportingCsv, setIsImportingCsv] = useState(false);
  const exportLock = useSubmitLock();
  const restoreLock = useSubmitLock();
  const [pendingRestore, setPendingRestore] = useState<{
    bundle: CompanyBackupBundle;
    backupRfc: string;
    backupName: string;
    polCount: number;
    accCount: number;
  } | null>(null);
  const restoreInputRef = useRef<HTMLInputElement>(null);
  const csvCatalogInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPendingRestore(null);
  }, [activeCompanyId]);

  const handleExportBackup = async () => {
    if (!activeCompany) return;
    await exportLock.runLocked(async () => {
      try {
        setIsExportingBackup(true);
        const bundle = await apiClient.exportCompanyBackup(activeCompany.id);
        downloadBlobFile(
          `LibrePaq_Backup_${activeCompany.rfc}_${getTodayLocalIso()}.json`,
          JSON.stringify(bundle, null, 2),
          'application/json;charset=utf-8'
        );
        toast.success('Respaldo descargado', 'El paquete de contabilidad fue generado exitosamente.');
      } catch (err: unknown) {
        toast.error(toFriendlyErrorMessage(err, 'No se pudo generar el respaldo.'));
      } finally {
        setIsExportingBackup(false);
      }
    });
  };

  const handleRestoreBackupFile = async (e: BackupFileSelection) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      let bundle: CompanyBackupBundle;
      try {
        bundle = readCompanyBackup(text);
      } catch {
        throw new Error('El archivo seleccionado no es un archivo de respaldo válido.');
      }

      setPendingRestore({
        bundle,
        backupRfc: bundle.company.rfc.toUpperCase(),
        backupName: bundle.company.name,
        polCount: bundle.polizas?.length || 0,
        accCount: bundle.accounts?.length || 0
      });
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo leer el archivo de respaldo.'));
    } finally {
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  };

  const cancelRestoreBackup = () => {
    setPendingRestore(null);
  };

  const confirmRestoreBackup = async () => {
    if (!pendingRestore) return;
    await restoreLock.runLocked(async () => {
      try {
        setIsRestoringBackup(true);
        const restored = await apiClient.restoreCompanyBackup(pendingRestore.bundle);
        toast.success('Respaldo restaurado', `La empresa ${restored.name} (${restored.rfc}) se recuperó correctamente.`);
        setPendingRestore(null);
        void queryClient.invalidateQueries({ queryKey: ['companies'] });
        invalidateAccountingQueries(queryClient);
      } catch (err: unknown) {
        toast.error(toFriendlyErrorMessage(err, 'No se pudo restaurar el respaldo.'));
      } finally {
        setIsRestoringBackup(false);
      }
    });
  };

  const handleImportCsvCatalog = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeCompanyId || isImportingCsv) return;
    try {
      setIsImportingCsv(true);
      await importCatalogoCsvFile(file, activeCompanyId, queryClient, toast);
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo importar el catálogo CSV.'));
    } finally {
      setIsImportingCsv(false);
      if (csvCatalogInputRef.current) csvCatalogInputRef.current.value = '';
    }
  };

  return {
    accountsList: { length: accounts.data ?? 0 },
    polizasData: { length: journals.data ?? 0 },
    cfdisList: { length: documents.data ?? 0 },
    isLoadingMetrics,
    isErrorMetrics,
    refetchMetrics,
    isExportingBackup,
    isRestoringBackup,
    isImportingCsv,
    pendingRestore,
    confirmRestoreBackup,
    cancelRestoreBackup,
    handleExportBackup,
    handleRestoreBackupFile,
    handleImportCsvCatalog,
    restoreInputRef,
    csvCatalogInputRef
  };
}
