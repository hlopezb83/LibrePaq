import React, { useState, useRef } from 'react';
import type { ParsedCerInfo } from '../../../shared/sat-certificate-parser';
import { CargaCertificadoContenido } from './CargaCertificadoContenido';

export interface SatFielDropzoneProps {
  cerFileName: string;
  keyFileName: string;
  hasCer: boolean;
  hasKey: boolean;
  onFilesSelected: (files: File[]) => Promise<void>;
  cerInputRef: React.RefObject<HTMLInputElement | null>;
  keyInputRef: React.RefObject<HTMLInputElement | null>;
  parsedCerInfo?: ParsedCerInfo | null;
  companyRfc?: string;
  isReadOnlyClient?: boolean;
}

export function useCargaCertificado({
  cerFileName,
  keyFileName,
  hasCer,
  hasKey,
  onFilesSelected,
  cerInputRef,
  keyInputRef,
  parsedCerInfo,
  companyRfc = '',
  isReadOnlyClient = false
}: SatFielDropzoneProps) {
  const [isDragging, setIsDragging] = useState(false);
  const combinedInputRef = useRef<HTMLInputElement | null>(null);

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (isReadOnlyClient) return;
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDragging(false);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (isReadOnlyClient) return;

    const droppedFiles = Array.from(e.dataTransfer.files || []);
    if (droppedFiles.length > 0) {
      await onFilesSelected(droppedFiles);
    }
  };

  const handleCombinedChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isReadOnlyClient) return;
    const selectedFiles = Array.from(e.target.files || []);
    if (selectedFiles.length > 0) {
      await onFilesSelected(selectedFiles);
    }
    if (combinedInputRef.current) combinedInputRef.current.value = '';
  };

  const bothReady = hasCer && hasKey;
  const isRfcMatch = Boolean(
    parsedCerInfo &&
    companyRfc &&
    parsedCerInfo.rfcTitular.toUpperCase() === companyRfc.toUpperCase()
  );

  return {
    cerFileName, keyFileName, hasCer, hasKey, cerInputRef, keyInputRef, parsedCerInfo,
    isReadOnlyClient, isDragging, combinedInputRef, handleDragOver, handleDragLeave,
    handleDrop, handleCombinedChange, bothReady, isRfcMatch
  };
}

export function SatFielDropzone(props: SatFielDropzoneProps) {
  const estado = useCargaCertificado(props);
  return <CargaCertificadoContenido {...estado} />;
}
