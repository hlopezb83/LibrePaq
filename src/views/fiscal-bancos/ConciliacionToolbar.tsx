import React, { useState } from 'react';
import { BookOpen, FileSpreadsheet, Filter, GitMerge, Loader2, Lock, Plus, Printer, RefreshCw, Sparkles, UploadCloud } from 'lucide-react';
import { Button, DropdownMenu, SearchInput, SectionCard, Select, type DropdownMenuItem } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { AccountWithBalance } from '../../shared/types';
import { parseBankXlsxRows, parseBankXlsxToCsv } from '../../shared/xlsx-bank-parser';

export { parseBankXlsxRows, parseBankXlsxToCsv };

interface ConciliacionToolbarProps {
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
  onAutoMatch: () => void;
  isAutoMatchPending: boolean;
  isWriteLocked: boolean;
  isReadOnly: boolean;
}

export function ConciliacionToolbar({
  effectiveBankId, setSelectedBankId, bankAccounts, onOpenLedger,
  showOnlyPending, onTogglePending, searchQuery = '', onSearchChange,
  csvInputRef, onCsvUpload, onCsvFile, isCsvUploading = false,
  onOpenPdfImport, onOpenAddLine, onExportExcel, isExportingExcel = false, onPrintPdf, canExport,
  onProposeN1, isSearchingN1, isApplyingN1, onAutoMatch, isAutoMatchPending,
  isWriteLocked, isReadOnly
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

  return (
    <SectionCard as="div" className="p-3.5! sm:p-4!" bodyClassName="space-y-3">
      <div className="flex flex-wrap items-center gap-2.5 min-w-0">
        <div className="flex items-center justify-between gap-2 w-full sm:w-auto">
          <label htmlFor="bank-acc-select" className="text-xs font-semibold text-slate-700 whitespace-nowrap">
            Cuenta Bancaria:
          </label>
          <div className="sm:hidden">{renderLedgerBtn(true)}</div>
        </div>
        <Select
          id="bank-acc-select"
          value={effectiveBankId}
          disabled={bankAccounts.length === 0}
          onChange={(e) => setSelectedBankId(e.target.value)}
          containerClassName="w-full min-w-0 sm:min-w-[220px] sm:flex-1"
          className="font-mono font-semibold pr-9"
        >
          {bankAccounts.length === 0 ? (
            <option value="">Sin cuentas bancarias 102-* configuradas en el catálogo</option>
          ) : (
            bankAccounts.map((b) => (
              <option key={b.id} value={b.id}>
                {b.code} — {b.name} (Saldo: {formatCurrency(b.finalBalance)})
              </option>
            ))
          )}
        </Select>

        <div className="hidden sm:contents">{renderLedgerBtn(false)}</div>

        {onSearchChange && (
          <SearchInput
            id="conciliacion-search"
            size="sm"
            value={searchQuery}
            onChange={onSearchChange}
            ariaLabel="Filtrar movimientos bancarios y contables"
            clearLabel="Limpiar búsqueda de movimientos"
            hintKey="/"
            aria-keyshortcuts="/"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="Filtrar ref., póliza, concepto o monto..."
            containerClassName="w-full md:w-72 shrink-0"
          />
        )}
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-2.5 border-t border-slate-100">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            aria-pressed={showOnlyPending}
            onClick={onTogglePending}
            title="Mostrar únicamente partidas sin conciliar en estado de cuenta y libros"
            leftIcon={<Filter className="w-3.5 h-3.5" aria-hidden="true" />}
            className={showOnlyPending ? 'bg-amber-100 hover:bg-amber-200 border-amber-300 text-amber-950' : ''}
          >
            Solo Pendientes
          </Button>

          <label
            htmlFor="bank-csv-upload"
            aria-busy={isBusyUpload}
            title={
              isWriteLocked
                ? lockTitle
                : !hasBankAccounts
                  ? 'Configura primero una cuenta bancaria 102-*'
                  : isBusyUpload
                    ? 'Procesando movimientos bancarios...'
                    : 'Importar CSV, TXT o XLSX Banco'
            }
            className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-2 rounded-xl text-xs font-semibold border shadow-2xs transition focus-within:outline-2 focus-within:outline-blue-600 focus-within:outline-offset-2 ${
              csvDisabled
                ? 'opacity-50 cursor-not-allowed bg-slate-100 text-slate-600 border-slate-200'
                : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700 cursor-pointer'
            }`}
          >
            <input
              id="bank-csv-upload"
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv,.txt,text/plain,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={csvDisabled}
              onChange={(ev) => void handleFileChange(ev)}
              className="visually-hidden"
            />
            {isBusyUpload ? (
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" aria-hidden="true" />
            ) : (
              <UploadCloud className="w-4 h-4 text-slate-600" aria-hidden="true" />
            )}
            <span>{isParsingXlsx ? 'Procesando Excel...' : isCsvUploading ? 'Importando...' : 'Importar CSV / TXT / XLSX'}</span>
          </label>

          <div className="hidden lg:contents">
            <Button
              variant="secondary"
              disabled={isWriteLocked || !hasBankAccounts}
              title={isWriteLocked ? lockTitle : !hasBankAccounts ? 'Sin cuenta bancaria 102-*' : 'Importar movimientos desde estado de cuenta bancario PDF'}
              onClick={onOpenPdfImport}
              leftIcon={<Sparkles className="w-4 h-4 text-blue-700" aria-hidden="true" />}
              className="border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-blue-800"
            >
              Importar PDF Bancario
            </Button>

            <Button
              variant="secondary"
              disabled={isWriteLocked || !hasBankAccounts}
              onClick={onOpenAddLine}
              title={isWriteLocked ? lockTitle : !hasBankAccounts ? 'Sin cuenta bancaria 102-*' : 'Agregar Línea Manual al Estado de Cuenta'}
              leftIcon={isWriteLocked ? <Lock className="w-4 h-4 text-slate-600" aria-hidden="true" /> : <Plus className="w-4 h-4 text-slate-600" aria-hidden="true" />}
            >
              Agregar Línea
            </Button>

            <Button
              variant="export-outline"
              loading={isExportingExcel}
              disabled={!canExport || isExportingExcel}
              onClick={onExportExcel}
              title={!canExport ? 'Sin datos de conciliación para exportar' : 'Exportar Cédula de Conciliación Bancaria en Excel (.xlsx)'}
              leftIcon={<FileSpreadsheet className="w-4 h-4" aria-hidden="true" />}
            >
              {isExportingExcel ? 'Exportando...' : 'Excel'}
            </Button>

            <Button
              variant="secondary"
              disabled={!canExport}
              onClick={onPrintPdf}
              title={!canExport ? 'Sin datos de conciliación para imprimir' : 'Imprimir / Guardar PDF Cédula Formal de Conciliación'}
              leftIcon={<Printer className="w-4 h-4 text-slate-600" aria-hidden="true" />}
            >
              PDF
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="hidden lg:contents">
            <Button
              variant="export-outline"
              loading={isSearchingN1}
              disabled={isApplyingN1 || isWriteLocked || !hasBankAccounts}
              title={isWriteLocked ? lockTitle : !hasBankAccounts ? 'Sin cuenta bancaria 102-*' : 'Buscar grupos de varias pólizas que sumen un solo movimiento bancario'}
              onClick={onProposeN1}
              leftIcon={<GitMerge className="w-4 h-4" aria-hidden="true" />}
            >
              {isSearchingN1 ? 'Buscando grupos...' : 'Conciliar Múltiples Pólizas'}
            </Button>
          </div>

          <Button
            variant="primary"
            loading={isAutoMatchPending}
            disabled={isWriteLocked || !hasBankAccounts}
            onClick={onAutoMatch}
            title={isWriteLocked ? lockTitle : !hasBankAccounts ? 'Sin cuenta bancaria 102-*' : 'Emparejar automáticamente movimientos coincidentes'}
            leftIcon={<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
            className="order-1 flex-1 sm:flex-initial min-w-0"
          >
            <span className="truncate">Conciliar Automáticamente</span>
          </Button>

          <div className="lg:hidden order-2 shrink-0">
            <DropdownMenu
              triggerLabel="Más acciones"
              triggerVariant="secondary"
              triggerSize="md"
              popoverAriaLabel="Acciones adicionales de conciliación bancaria"
              popoverClassName="w-60 max-w-[calc(100vw-2rem)]"
              items={secondaryMenuItems}
            />
          </div>
        </div>
      </div>
    </SectionCard>
  );
}
