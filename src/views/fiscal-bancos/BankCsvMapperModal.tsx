import { useEffect, useMemo, useRef, useState } from 'react';
import { detectBankCsvMapping, mapBankCsvRows, type BankCsvColumnMapping, type BankCsvPresetId, type NormalizedBankCsvRow } from '../../shared/csv-bank-mapper';
export { useBankCsvMapperState } from './useBancoCsvImportacion';
import { BancoCsvColumnas } from './BancoCsvColumnas';

export interface BankCsvDraft {
  fileName: string;
  headers: string[];
  rows: string[][];
  initialMapping: BankCsvColumnMapping;
}

export interface BankCsvMapperModalProps extends BankCsvDraft {
  isOpen: boolean;
  fallbackDate: string;
  isSubmitting?: boolean;
  onClose: () => void;
  onConfirmImport: (rows: NormalizedBankCsvRow[]) => Promise<void> | void;
}

export function useVistaCsvBanco({
  isOpen,
  fileName,
  headers,
  rows,
  initialMapping,
  fallbackDate,
  isSubmitting = false,
  onClose,
  onConfirmImport
}: BankCsvMapperModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [mapping, setMapping] = useState<BankCsvColumnMapping>(initialMapping);

  useEffect(() => {
    setMapping(initialMapping);
  }, [initialMapping, isOpen]);

  const { mappedRows, mappingError } = useMemo(() => {
    try {
      return { mappedRows: mapBankCsvRows(rows, mapping, fallbackDate), mappingError: '' };
    } catch (error) {
      return { mappedRows: [], mappingError: error instanceof Error ? error.message : 'Importe inválido' };
    }
  }, [rows, mapping, fallbackDate]);

  const skippedCount = Math.max(0, rows.length - mappedRows.length);
  const previewRows = mappedRows.slice(0, 5);

  const columnOptions = headers.map((h, idx) => ({
    value: String(idx),
    label: h ? `${idx + 1}. ${h}` : `Columna ${idx + 1}`
  }));

  const handlePresetChange = (preset: BankCsvPresetId) => {
    setMapping(detectBankCsvMapping(headers, rows, preset));
  };

  const updateCol = (field: 'fechaCol' | 'descripcionCol' | 'referenciaCol' | 'cargoCol' | 'abonoCol' | 'montoCol', val: string) => {
    const parsed = Number(val);
    setMapping((prev) => ({
      ...prev,
      [field]: Number.isFinite(parsed) ? parsed : -1
    }));
  };

  return {
    isOpen, fileName, isSubmitting, onClose, onConfirmImport, dialogRef, mapping, setMapping,
    mappingError, mappedRows, skippedCount, previewRows, columnOptions, handlePresetChange, updateCol
  };
}

export function BankCsvMapperModal(props: BankCsvMapperModalProps) {
  const estado = useVistaCsvBanco(props);
  return <BancoCsvColumnas {...estado} />;
}
