import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useToast } from '../../context/ToastContext';
import { downloadBlobFile } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { buildSatMetadataReconciliationCsv, parseSatMetadataTxt, reconcileSatMetadataWithVault, type SatMetadataInvalidLine, type SatMetadataRow, type SatReconciliationStatus } from '../../shared/sat-metadata-parser';
import type { CfdiDocument, Company } from '../../shared/types';
import { ConciliarMetadatosContenido } from './ConciliarMetadatosContenido';

export interface SatMetadataReconcileModalProps {
  dialogRef?: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  onClose: () => void;
  cfdis: CfdiDocument[];
  company?: Company | null;
}

export type CategoryFilter = 'ALL' | SatReconciliationStatus;
const VIRTUALIZE_THRESHOLD = 50;

function readTxtFileWithFileReader(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error(`No se pudo leer ${file.name}`));
    reader.readAsText(file, 'utf-8');
  });
}

export function useConciliarMetadatos({
  dialogRef, isOpen, onClose, cfdis, company
}: SatMetadataReconcileModalProps) {
  const internalDialogRef = useRef<HTMLDialogElement | null>(null);
  const resolvedDialogRef = dialogRef ?? internalDialogRef;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const toast = useToast();

  const [loadedFiles, setLoadedFiles] = useState<string[]>([]);
  const [metadataRows, setMetadataRows] = useState<SatMetadataRow[]>([]);
  const [invalidLines, setInvalidLines] = useState<SatMetadataInvalidLine[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [isReading, setIsReading] = useState(false);

  useEffect(() => {
    setLoadedFiles([]); setMetadataRows([]); setInvalidLines([]); setCategoryFilter('ALL');
  }, [company?.id]);

  const result = useMemo(
    () => (metadataRows.length > 0 ? reconcileSatMetadataWithVault(metadataRows, cfdis, company?.rfc) : null),
    [metadataRows, cfdis, company?.rfc]
  );

  const visibleFindings = useMemo(() => {
    if (!result) return [];
    return categoryFilter === 'ALL' ? result.findings : result.findings.filter((f) => f.status === categoryFilter);
  }, [result, categoryFilter]);

  const shouldVirtualize = visibleFindings.length > VIRTUALIZE_THRESHOLD;
  const rowVirtualizer = useVirtualizer({
    count: shouldVirtualize ? visibleFindings.length : 0,
    getScrollElement: () => tableScrollRef.current,
    estimateSize: () => 56,
    overscan: 10
  });
  const virtualRows = shouldVirtualize ? rowVirtualizer.getVirtualItems() : [];
  const totalVirtualHeight = shouldVirtualize ? rowVirtualizer.getTotalSize() : 0;
  const paddingTop = virtualRows.length > 0 ? (virtualRows[0]?.start ?? 0) : 0;
  const paddingBottom = virtualRows.length > 0
    ? totalVirtualHeight - (virtualRows[virtualRows.length - 1]?.end ?? 0)
    : 0;

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length === 0) return;
    setIsReading(true);
    try {
      const nextRows: SatMetadataRow[] = [], nextInvalid: SatMetadataInvalidLine[] = [], nextNames: string[] = [];
      for (const file of files) {
        const parsed = parseSatMetadataTxt(await readTxtFileWithFileReader(file));
        nextRows.push(...parsed.rows);
        nextInvalid.push(...parsed.invalidLines);
        nextNames.push(file.name);
      }
      if (nextRows.length === 0 && nextInvalid.length > 0) {
        toast.warning('Sin registros válidos', 'Los archivos seleccionados no contienen filas válidas de Metadata SAT.');
      } else if (nextRows.length > 0) {
        toast.success('Metadata SAT cargada', `Se procesaron ${nextRows.length} comprobante(s) desde ${nextNames.length} archivo(s).`);
      }
      setLoadedFiles((prev) => Array.from(new Set([...prev, ...nextNames])));
      setMetadataRows((prev) => [...prev, ...nextRows]);
      setInvalidLines((prev) => [...prev, ...nextInvalid]);
    } catch (err: unknown) {
      toast.error('Error al leer archivo', toFriendlyErrorMessage(err, 'No se pudo leer el .txt de Metadata SAT.'));
    } finally {
      setIsReading(false);
      e.target.value = '';
    }
  };

  const handleClear = () => {
    setLoadedFiles([]); setMetadataRows([]); setInvalidLines([]); setCategoryFilter('ALL');
  };

  const handleExportCsv = () => {
    if (!result || result.findings.length === 0) return;
    const csv = buildSatMetadataReconciliationCsv(result, company);
    const filename = `Conciliacion_Metadata_SAT_${company?.rfc || 'Empresa'}.csv`;
    downloadBlobFile(filename, csv, 'text/csv;charset=utf-8;');
    toast.success('Exportación lista', `Se exportaron ${result.findings.length} hallazgos a ${filename}.`);
  };

  const summary = result?.summary;

  return {
    isOpen, onClose, company, resolvedDialogRef, fileInputRef, tableScrollRef, loadedFiles,
    metadataRows, invalidLines, categoryFilter, setCategoryFilter, isReading, result,
    visibleFindings, shouldVirtualize, virtualRows, paddingTop, paddingBottom,
    handleFilesSelected, handleClear, handleExportCsv, summary
  };
}

export function SatMetadataReconcileModal(props: SatMetadataReconcileModalProps) {
  const estado = useConciliarMetadatos(props);
  return <ConciliarMetadatosContenido {...estado} />;
}
