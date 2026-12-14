import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { POLIZA_INVALIDATION_SCOPES } from './usePolizasMutations';
import { usePolizaImportPeriodLocks } from './usePolizasDataQueries';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { Account } from '../../shared/types';
import { executePolizaImportBatch } from '../../lib/services/poliza-import-formats';
import { buildPolizaImportPreview, type PolizaImportPreview } from '../../lib/services/poliza-import-parser';
import { DialogoImportacionPolizas } from './DialogoImportacionPolizas';

interface PolizaImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  currentYear: number;
  affectableAccounts: Account[];
  isReadOnlyClient: boolean;
}

interface RawImportSource {
  fileName: string;
  textContent?: string;
  arrayBuffer?: ArrayBuffer;
}

export function useImportacionPolizas({
  isOpen,
  onClose,
  companyId,
  currentYear,
  affectableAccounts,
  isReadOnlyClient
}: PolizaImportModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const toast = useToast();
  const queryClient = useQueryClient();
  const importLock = useSubmitLock();

  const [fileName, setFileName] = useState('');
  const [rawSource, setRawSource] = useState<RawImportSource | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [importedKeys, setImportedKeys] = useState<Set<string>>(() => new Set());
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    if (isOpen) setConfirmDiscard(false);
  }, [isOpen]);

  const yearsToCheck = useMemo(() => {
    const years = new Set<number>([currentYear]);
    if (rawSource) {
      const basePreview = buildPolizaImportPreview({ ...rawSource, affectableAccounts, lockedPeriods: new Set() });
      for (const p of basePreview.polizas) if (p.ejercicio >= 2000 && p.ejercicio <= 2100) years.add(p.ejercicio);
    }
    return Array.from(years).sort((a, b) => a - b);
  }, [rawSource, affectableAccounts, currentYear]);

  const { lockedPeriods, isCheckingLocks } = usePolizaImportPeriodLocks({ isOpen, companyId, yearsToCheck });

  const preview = useMemo<PolizaImportPreview | null>(
    () => (rawSource ? buildPolizaImportPreview({ ...rawSource, affectableAccounts, lockedPeriods }) : null),
    [rawSource, affectableAccounts, lockedPeriods]
  );

  const processImportFile = async (file: File) => {
    setFileName(file.name); setImportedKeys(new Set()); setImportErrors([]); setConfirmDiscard(false);
    try {
      const buffer = await file.arrayBuffer();
      if (file.name.toLowerCase().endsWith('.xlsx')) {
        setRawSource({ fileName: file.name, arrayBuffer: buffer });
      } else {
        let text = new TextDecoder('utf-8').decode(buffer);
        if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buffer);
        setRawSource({ fileName: file.name, textContent: text });
      }
    } catch (err) {
      const msg = toFriendlyErrorMessage(err, 'No fue posible leer el archivo seleccionado.');
      setRawSource(null); setFileName(''); setImportErrors([msg]);
      toast.error('Error al leer archivo', msg);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) await processImportFile(file);
    e.target.value = '';
  };

  const handleDropFile = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault(); setIsDragOver(false);
    if (isImporting) return;
    const file = e.dataTransfer.files?.[0];
    if (file) await processImportFile(file);
  };

  const clearSelectedFile = () => {
    setRawSource(null); setFileName(''); setImportedKeys(new Set()); setImportErrors([]); setConfirmDiscard(false);
  };

  const handleSafeClose = () => {
    if (isImporting) return;
    if (confirmDiscard) {
      requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLButtonElement>('[role="alertdialog"] button')?.focus());
      return;
    }
    if (rawSource) { setConfirmDiscard(true); return; }
    onClose();
  };

  const pendingValidPolizas = useMemo(
    () => (preview ? preview.polizas.filter((p) => p.canImport && !importedKeys.has(p.key)) : []),
    [preview, importedKeys]
  );

  const handleImportValid = async () => {
    if (!preview || pendingValidPolizas.length === 0 || isImporting || isCheckingLocks || isReadOnlyClient) return;
    await importLock.runLocked(async () => {
      setIsImporting(true);
      setImportErrors([]);
      try {
        const { createdCount, failedMessages } = await executePolizaImportBatch({
          companyId,
          polizas: pendingValidPolizas,
          onImported: (key) => setImportedKeys((prev) => new Set(prev).add(key))
        });
        invalidateAccountingQueries(queryClient, POLIZA_INVALIDATION_SCOPES, companyId);
        if (createdCount > 0) toast.success(`${createdCount} póliza(s) importada(s) correctamente`);
        if (failedMessages.length > 0) {
          setImportErrors(failedMessages);
          toast.error('Algunas pólizas no se pudieron importar', failedMessages[0]!);
        } else if (createdCount > 0) {
          clearSelectedFile();
          onClose();
        }
      } finally {
        setIsImporting(false);
      }
    });
  };

  const importDisabledReason = isImporting
    ? 'Importación en curso...'
    : isCheckingLocks
      ? 'Verificando candados de periodo...'
      : isReadOnlyClient
        ? 'Modo solo lectura: no es posible importar pólizas'
        : !preview
          ? 'Selecciona primero un archivo CSV, XLSX o TXT para previsualizar'
          : pendingValidPolizas.length === 0
            ? 'No hay pólizas válidas pendientes por importar'
            : undefined;

  return {
    isOpen, onClose, currentYear, affectableAccounts, isReadOnlyClient, dialogRef, fileName,
    rawSource, isImporting, isDragOver, setIsDragOver, importedKeys, importErrors,
    confirmDiscard, setConfirmDiscard, isCheckingLocks, preview, handleFileChange,
    handleDropFile, clearSelectedFile, handleSafeClose, pendingValidPolizas,
    handleImportValid, importDisabledReason
  };
}

export function PolizaImportModal(props: PolizaImportModalProps) {
  const estado = useImportacionPolizas(props);
  return <DialogoImportacionPolizas {...estado} />;
}
