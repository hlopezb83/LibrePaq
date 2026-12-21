import { useEffect, useRef, useState, type ChangeEvent, type RefObject } from 'react';
import { useCompany } from '../../context/CompanyContext';
import type { Company, CompanyBackupBundle } from '../../shared/types';
import { PanelRespaldos } from './PanelRespaldos';

interface PendingBackupRestore {
  bundle: CompanyBackupBundle;
  backupRfc: string;
  backupName: string;
  polCount: number;
  accCount: number;
}

export interface AjustesRespaldosTabProps {
  activeCompany: Company;
  accountsList?: { readonly length: number };
  polizasData?: { readonly length: number };
  cfdisList?: { readonly length: number };
  isLoadingMetrics?: boolean;
  isErrorMetrics?: boolean;
  refetchMetrics?: () => void;
  isExportingBackup: boolean;
  isRestoringBackup: boolean;
  isImportingCsv?: boolean;
  pendingRestore: PendingBackupRestore | null;
  confirmRestoreBackup: () => void;
  cancelRestoreBackup: () => void;
  handleExportBackup: () => void;
  handleRestoreBackupFile: (e: ChangeEvent<HTMLInputElement>) => void;
  handleImportCsvCatalog: (e: ChangeEvent<HTMLInputElement>) => void;
  restoreInputRef: RefObject<HTMLInputElement | null>;
  csvCatalogInputRef: RefObject<HTMLInputElement | null>;
  canExportBackup?: boolean;
  canRestoreBackup?: boolean;
  canImportCsv?: boolean;
}

export function usePanelRespaldos({
  activeCompany,
  accountsList,
  polizasData,
  cfdisList,
  isLoadingMetrics = false,
  isErrorMetrics = false,
  refetchMetrics,
  isExportingBackup,
  isRestoringBackup,
  isImportingCsv = false,
  pendingRestore,
  confirmRestoreBackup,
  cancelRestoreBackup,
  handleExportBackup,
  handleRestoreBackupFile,
  handleImportCsvCatalog,
  restoreInputRef,
  csvCatalogInputRef,
  canExportBackup,
  canRestoreBackup = true,
  canImportCsv = true
}: AjustesRespaldosTabProps) {
  const { canManageFiscalConfig } = useCompany();
  const allowExportBackup = canExportBackup ?? canManageFiscalConfig;
  const restoreDialogRef = useRef<HTMLDialogElement>(null);
  const [confirmRfcText, setConfirmRfcText] = useState('');
  const [isContpaqWizardOpen, setIsContpaqWizardOpen] = useState(false);

  useEffect(() => {
    setConfirmRfcText('');
  }, [pendingRestore]);

  const isRfcMismatch = Boolean(
    pendingRestore && pendingRestore.backupRfc !== activeCompany.rfc.toUpperCase()
  );
  const isRfcConfirmMatched =
    !isRfcMismatch || confirmRfcText.trim().toUpperCase() === pendingRestore?.backupRfc;

  return {
    activeCompany, accountsList, polizasData, cfdisList, isLoadingMetrics, isErrorMetrics,
    refetchMetrics, isExportingBackup, isRestoringBackup, isImportingCsv, pendingRestore,
    confirmRestoreBackup, cancelRestoreBackup, handleExportBackup, handleRestoreBackupFile,
    handleImportCsvCatalog, restoreInputRef, csvCatalogInputRef, canRestoreBackup,
    canImportCsv, allowExportBackup, restoreDialogRef, confirmRfcText, setConfirmRfcText,
    isContpaqWizardOpen, setIsContpaqWizardOpen, isRfcMismatch, isRfcConfirmMatched
  };
}

export function AjustesRespaldosTab(props: AjustesRespaldosTabProps) {
  const estado = usePanelRespaldos(props);
  return <PanelRespaldos {...estado} />;
}
