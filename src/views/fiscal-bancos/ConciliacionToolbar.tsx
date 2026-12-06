import React, { useState } from 'react';
import { XMLParser } from 'fast-xml-parser';
import { strFromU8, unzipSync } from 'fflate';
import {
  BookOpen, FileSpreadsheet, Filter, GitMerge, Loader2, Lock, Plus, Printer, RefreshCw, Sparkles, UploadCloud
} from 'lucide-react';
import { Button, SectionCard, Select } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { AccountWithBalance } from '../../shared/types';

const xlsxParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  isArray: (name) => name === 'si' || name === 'r' || name === 'row' || name === 'c'
});

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Za-z]/g, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function extractNodeText(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join('');
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if ('#text' in obj) return String(obj['#text'] ?? '');
    if ('t' in obj) return extractNodeText(obj.t);
    if ('r' in obj) return extractNodeText(obj.r);
  }
  return '';
}

export function parseBankXlsxRows(buffer: ArrayBuffer): string[][] {
  const files = unzipSync(new Uint8Array(buffer));
  const sharedStrings: string[] = [];
  const ssBytes = files['xl/sharedStrings.xml'];
  if (ssBytes) {
    const parsedSs = xlsxParser.parse(strFromU8(ssBytes)) as { sst?: { si?: unknown[] } };
    for (const si of parsedSs.sst?.si ?? []) {
      sharedStrings.push(extractNodeText(si));
    }
  }
  const sheetPath =
    Object.keys(files)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()[0] ?? '';
  if (!sheetPath || !files[sheetPath]) return [];

  const parsedSheet = xlsxParser.parse(strFromU8(files[sheetPath])) as {
    worksheet?: { sheetData?: { row?: Array<{ c?: Array<Record<string, unknown>> }> } };
  };
  const rows: string[][] = [];
  for (const row of parsedSheet.worksheet?.sheetData?.row ?? []) {
    const outRow: string[] = [];
    for (const cell of row.c ?? []) {
      const ref = typeof cell['@_r'] === 'string' ? cell['@_r'] : '';
      const idx = ref ? colRefToIndex(ref) : outRow.length;
      const type = typeof cell['@_t'] === 'string' ? cell['@_t'] : '';
      let val = '';
      if (type === 's') {
        const ssIdx = Number(cell.v ?? -1);
        val = ssIdx >= 0 && ssIdx < sharedStrings.length ? (sharedStrings[ssIdx] ?? '') : '';
      } else if (type === 'inlineStr') {
        val = extractNodeText(cell.is);
      } else if (cell.v !== undefined && cell.v !== null) {
        val = String(cell.v);
      }
      outRow[idx] = val;
    }
    if (outRow.some((v) => v !== undefined && v.trim() !== '')) {
      rows.push(Array.from({ length: outRow.length }, (_, i) => outRow[i] ?? ''));
    }
  }
  return rows;
}

export function parseBankXlsxToCsv(buffer: ArrayBuffer): string {
  const escape = (val: string) =>
    val.includes(',') || val.includes('"') || val.includes('\n') || val.includes('\r')
      ? `"${val.replace(/"/g, '""')}"`
      : val;
  return parseBankXlsxRows(buffer)
    .map((r) => r.map(escape).join(','))
    .join('\r\n');
}

interface ConciliacionToolbarProps {
  effectiveBankId: string;
  setSelectedBankId: (id: string) => void;
  bankAccounts: AccountWithBalance[];
  onOpenLedger: (id: string) => void;
  showOnlyPending: boolean;
  onTogglePending: () => void;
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
  showOnlyPending, onTogglePending, csvInputRef, onCsvUpload, onCsvFile, isCsvUploading = false,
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

  return (
    <SectionCard as="div" className="p-3.5! sm:p-4!" bodyClassName="space-y-3">
      <div className="flex flex-wrap items-center gap-2.5 min-w-0">
        <label htmlFor="bank-acc-select" className="text-xs font-semibold text-slate-700 whitespace-nowrap">
          Cuenta Bancaria:
        </label>
        <Select
          id="bank-acc-select"
          value={effectiveBankId}
          disabled={bankAccounts.length === 0}
          onChange={(e) => setSelectedBankId(e.target.value)}
          containerClassName="w-full min-w-0 sm:min-w-[240px] sm:flex-1"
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

        <Button
          variant="secondary"
          disabled={!hasBankAccounts}
          title={hasBankAccounts ? 'Abrir Libro Mayor de esta cuenta bancaria' : 'No hay cuentas bancarias 102-* configuradas'}
          onClick={() => onOpenLedger(effectiveBankId)}
          leftIcon={<BookOpen className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
        >
          Libro Mayor
        </Button>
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
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border shadow-2xs transition focus-within:outline-2 focus-within:outline-blue-600 focus-within:outline-offset-2 ${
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

        <div className="flex flex-wrap items-center gap-2 min-w-0">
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

          <Button
            variant="primary"
            loading={isAutoMatchPending}
            disabled={isWriteLocked || !hasBankAccounts}
            onClick={onAutoMatch}
            title={isWriteLocked ? lockTitle : !hasBankAccounts ? 'Sin cuenta bancaria 102-*' : 'Emparejar automáticamente movimientos coincidentes'}
            leftIcon={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
          >
            Conciliar Automáticamente
          </Button>
        </div>
      </div>
    </SectionCard>
  );
}
