import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { upsert69BBatchToLocalServer } from '../../lib/api/sat-69b.api';
import { hasActiveCloudSession, hasCloudClient, isSupabaseConfigured } from '../../lib/cloud-session';
import { decodeSat69BCsvBytes, getLoaded69BDatabase, getLoaded69BMeta, parseSat69BCsv, save69BDatabase, type Sat69BParseResult } from '../../lib/sat-69b-storage';
import { Lista69BContenido } from './Lista69BContenido';

export interface Importar69BModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportComplete: (count: number) => void;
}

export function useImportarLista69B({
  isOpen,
  onClose,
  onImportComplete
}: Importar69BModalProps) {
  const { isSuperAdmin } = useAuth();
  const { activeCompanyId } = useCompany();
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [parseResult, setParseResult] = useState<Sat69BParseResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ done: number; total: number } | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const isSyncing = Boolean(syncProgress);
  const isBusy = isSyncing || isProcessing;

  useEffect(() => {
    if (!isOpen) return;
    setParseResult(null);
    setParseError(null);
    setFileName(null);
    setSyncProgress(null);
    setIsDragging(false);
  }, [isOpen]);

  if (!isOpen) return null;

  const meta = getLoaded69BMeta();
  const currentDbSize = Math.max(getLoaded69BDatabase().size, meta?.totalCount ?? 0);

  const processCsvFile = (file: File, resetInput?: () => void) => {
    setFileName(file.name);
    setParseError(null);
    setParseResult(null);
    setIsProcessing(true);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const buffer = event.target?.result;
        const text =
          buffer instanceof ArrayBuffer
            ? decodeSat69BCsvBytes(new Uint8Array(buffer))
            : String(buffer ?? '');
        const parsed = parseSat69BCsv(text);
        if (parsed.total === 0) {
          setParseError('No se encontraron registros 69-B válidos en el CSV seleccionado.');
        }
        setParseResult(parsed);
      } catch (err: unknown) {
        setParseError(toFriendlyErrorMessage(err, 'No se pudo leer el archivo CSV seleccionado.'));
      } finally {
        setIsProcessing(false);
        resetInput?.();
      }
    };
    reader.onerror = () => {
      setParseError('No se pudo abrir el archivo CSV seleccionado.');
      setIsProcessing(false);
      resetInput?.();
    };
    reader.readAsArrayBuffer(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    processCsvFile(file, () => {
      e.target.value = '';
    });
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isBusy && !isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (isBusy) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv') && !file.type.includes('csv') && !file.type.includes('text')) {
      setParseError('Por favor arrastra un archivo en formato CSV (.csv) oficial del SAT.');
      return;
    }
    processCsvFile(file);
  };

  const handleApply = async () => {
    if (!parseResult || syncProgress) return;
    const array = Array.from(parseResult.records.values());
    let cloudSynced = false;

    if (isSuperAdmin && isSupabaseConfigured && hasCloudClient()) {
      try {
        setParseError(null);
        setSyncProgress({ done: 0, total: array.length });
        if (await hasActiveCloudSession()) {
          await apiClient.upsert69BBatchToCloud(array, {
            companyId: activeCompanyId || undefined,
            onProgress: (done, total) => setSyncProgress({ done, total })
          });
          cloudSynced = true;

          if (activeCompanyId) {
            try {
              const cfdis = await apiClient.getCfdis(activeCompanyId, { includeXml: false });
              const rfcs = cfdis.flatMap((c) => [c.emisorRfc, c.receptorRfc]);
              await apiClient.checkRfcsAgainstCloud69B(rfcs, activeCompanyId);
            } catch {
              // No bloquear el cierre si falla el re-cruce automático de CFDIs
            }
          }
        }
      } catch (err: unknown) {
        const msg = toFriendlyErrorMessage(err, 'Error sincronizando padrón 69-B con la nube.');
        setParseError(msg);
        toast.error(msg);
        setSyncProgress(null);
        return;
      }
    }

    if (isSuperAdmin && !isSupabaseConfigured) {
      try {
        setParseError(null);
        setSyncProgress({ done: 0, total: array.length });
        await upsert69BBatchToLocalServer(array, (done, total) => setSyncProgress({ done, total }));
      } catch (err: unknown) {
        const msg = toFriendlyErrorMessage(err, 'Error guardando padrón 69-B en el servidor local.');
        setParseError(msg);
        toast.error(msg);
        setSyncProgress(null);
        return;
      }
    }

    save69BDatabase(array, { cloudSynced });
    setSyncProgress(null);
    onImportComplete(parseResult.total);
    onClose();
  };

  return {
    isOpen, onClose, isSuperAdmin, fileInputRef, dialogRef, parseResult, parseError,
    isProcessing, isDragging, syncProgress, fileName, isSyncing, isBusy, currentDbSize,
    handleFileChange, handleDragOver, handleDragLeave, handleDrop, handleApply
  };
}

export function Importar69BModal(props: Importar69BModalProps) {
  const estado = useImportarLista69B(props);
  return estado && <Lista69BContenido {...estado} />;
}
