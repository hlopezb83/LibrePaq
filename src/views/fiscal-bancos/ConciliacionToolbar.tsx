import React, { useState } from 'react';
import { BookOpen, FileSpreadsheet, GitMerge, Lock, Plus, Printer, Sparkles } from 'lucide-react';
import { Button, type DropdownMenuItem } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { AccountWithBalance } from '../../shared/types';
import { parseBankXlsxRows, parseBankXlsxToCsv } from '../../shared/xlsx-bank-parser';
import { ConciliacionHerramientas } from './ConciliacionHerramientas';

export { parseBankXlsxRows, parseBankXlsxToCsv };

interface ConciliacionToolbarProps {
  nominalUsd?: boolean;
  hasReceipt?: boolean;
  effectiveBankId: string;
  setSelectedBankId: (id: string) => void;
  bankAccounts: AccountWithBalance[];
  onOpenLedger: (id: string) => void;
  showOnlyPending: boolean;
  onTogglePending: () => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  csvInputRef: React.RefObject<HTMLInputElement | null>;
  onCsvUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onCsvFile?: (file: File) => void | Promise<void>;
  isCsvUploading?: boolean;
  onOpenPdfImport: () => void;
  onOpenAddLine: () => void;
  onExportExcel: () => void;
  isExportingExcel?: boolean;
  onPrintPdf: () => void;
  canExport: boolean;
  onProposeN1: () => void;
  isSearchingN1: boolean;
  isApplyingN1: boolean;
  requiresReview?: boolean;
  individualOnly?: boolean;
  refresh?: () => void;
  refreshing?: boolean;
  onAutoMatch: () => void;
  isAutoMatchPending: boolean;
  isWriteLocked: boolean;
  isReadOnly: boolean;
}

export function useHerramientasBanco({
  effectiveBankId, setSelectedBankId, bankAccounts, onOpenLedger,
  showOnlyPending, onTogglePending, searchQuery = '', onSearchChange,
  csvInputRef, onCsvUpload, onCsvFile, isCsvUploading = false,
  onOpenPdfImport, onOpenAddLine, onExportExcel, isExportingExcel = false, onPrintPdf, canExport,
  onProposeN1, isSearchingN1, isApplyingN1, requiresReview, onAutoMatch, isAutoMatchPending,
  isWriteLocked, isReadOnly, hasReceipt = false, nominalUsd = false, individualOnly, refresh, refreshing
}: ConciliacionToolbarProps) {
  const toast = useToast();
  const [isParsingXlsx, setIsParsingXlsx] = useState(false);
  const lockTitle = isReadOnly ? 'Modo solo lectura' : 'Periodo bloqueado ante el SAT';
  const hasBankAccounts = bankAccounts.length > 0 && Boolean(effectiveBankId);
  const isBusyUpload = isCsvUploading || isParsingXlsx;
  const csvDisabled = isWriteLocked || isBusyUpload || !hasBankAccounts;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      e.target.value = '';
      return;
    }
    if (!/\.xlsx$/i.test(file.name)) {
      if (onCsvFile) {
        e.target.value = '';
        await onCsvFile(file);
      } else {
        onCsvUpload(e);
      }
      return;
    }
    setIsParsingXlsx(true);
    try {
      const buf = await file.arrayBuffer();
      const csvText = parseBankXlsxToCsv(buf);
      if (!csvText.trim()) throw new Error('El archivo Excel (.xlsx) no contiene movimientos legibles.');
      const csvFile = new File([csvText], file.name.replace(/\.xlsx$/i, '.csv'), { type: 'text/csv' });
      if (onCsvFile) {
        await onCsvFile(csvFile);
      } else {
        onCsvUpload(e);
      }
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo procesar el archivo Excel (.xlsx).'));
    } finally {
      setIsParsingXlsx(false);
      e.target.value = '';
    }
  };

  const secondaryMenuItems: DropdownMenuItem[] = [
    {
      id: 'import-pdf',
      label: 'Importar PDF Bancario',
      icon: <Sparkles className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />,
      disabled: isWriteLocked || !hasBankAccounts,
      onSelect: onOpenPdfImport
    },
    {
      id: 'add-line',
      label: 'Agregar Línea Manual',
      icon: isWriteLocked
        ? <Lock className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
        : <Plus className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />,
      disabled: isWriteLocked || !hasBankAccounts,
      onSelect: onOpenAddLine
    },
    {
      id: 'propose-n1',
      label: isSearchingN1 ? 'Buscando grupos...' : 'Conciliar Múltiples Pólizas',
      icon: <GitMerge className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />,
      disabled: isSearchingN1 || isApplyingN1 || isWriteLocked || !hasBankAccounts,
      onSelect: onProposeN1
    },
    {
      id: 'export-excel',
      label: isExportingExcel ? 'Exportando Excel...' : 'Exportar Excel (.xlsx)',
      icon: <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />,
      disabled: !canExport || isExportingExcel,
      onSelect: onExportExcel
    },
    {
      id: 'print-pdf',
      label: 'Imprimir / Guardar PDF',
      icon: <Printer className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />,
      disabled: !canExport,
      onSelect: onPrintPdf
    }
  ];

  const renderLedgerBtn = (mobile: boolean) => (
    <Button
      variant="secondary"
      size={mobile ? 'sm' : 'md'}
      disabled={!hasBankAccounts}
      title={hasBankAccounts ? 'Abrir Libro Mayor de esta cuenta bancaria' : 'No hay cuentas bancarias 102-* configuradas'}
      onClick={() => onOpenLedger(effectiveBankId)}
      leftIcon={<BookOpen className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
    >
      Libro Mayor
    </Button>
  );

  return {
    effectiveBankId, setSelectedBankId, bankAccounts, showOnlyPending, onTogglePending,
    searchQuery, onSearchChange, csvInputRef, isCsvUploading, onOpenPdfImport, onOpenAddLine,
    onExportExcel, isExportingExcel, onPrintPdf, canExport, onProposeN1, isSearchingN1,
    isApplyingN1, requiresReview, onAutoMatch, isAutoMatchPending, isWriteLocked, isParsingXlsx, lockTitle,
    hasBankAccounts, isBusyUpload, csvDisabled, handleFileChange, hasReceipt,
    nominalUsd, individualOnly, refresh, refreshing,
    secondaryMenuItems: secondaryMenuItems.filter(item =>
      !(individualOnly && item.id === 'propose-n1') && !(hasReceipt && (item.id === 'import-pdf' || item.id === 'add-line'))
      && !(nominalUsd && ['propose-n1', 'export-excel', 'print-pdf'].includes(item.id))),
    renderLedgerBtn
  };
}

export function ConciliacionToolbar(props: ConciliacionToolbarProps) {
  const estado = useHerramientasBanco(props);
  return <ConciliacionHerramientas {...estado} />;
}
