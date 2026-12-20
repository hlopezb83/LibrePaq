import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { bankN1Client } from '../../lib/bank-n1-client';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { bufferToBase64 } from '../../shared/gemini-csf-extractor';
import type { EditableBankPdfRow } from './bancoPdfValidacion';
import { EstadoCuentaPdfContenido } from './EstadoCuentaPdfContenido';

interface BankPdfImportModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  accountId: string;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  onImported: (importedCompanyId: string) => void;
}

interface PdfMetaInfo { banco: string; cuenta: string; moneda: string; periodo: string; }

const ERROR_MESSAGES: Record<string, string> = {
  AI_NOT_CONFIGURED: 'El lector inteligente de PDF no está activo en este servidor. Contacta a soporte.',
  FILE_TOO_LARGE: 'El PDF excede el límite máximo permitido (7.5 MB).',
  INVALID_DOCUMENT: 'El archivo no parece ser un estado de cuenta bancario legible.',
  AI_UNAVAILABLE: 'El lector inteligente de PDF no respondió a tiempo. Intenta nuevamente.'
};

export function useEstadoCuentaPdf({
  dialogRef, isOpen, onClose, companyId, accountId, isPeriodLocked, isReadOnlyClient = false, onImported
}: BankPdfImportModalProps) {
  const toast = useToast();
  const isLocked = isPeriodLocked || isReadOnlyClient;
  const importLock = useSubmitLock();
  const [rows, setRows] = useState<EditableBankPdfRow[]>([]);
  const [meta, setMeta] = useState<PdfMetaInfo | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const activeKey = `${companyId}::${accountId}`;
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;
  const fallbackCounterRef = useRef(0);

  const resetState = useCallback(() => {
    setRows([]);
    setMeta(null);
    setExtractError(null);
    setIsExtracting(false);
    setIsImporting(false);
    setConfirmDiscard(false);
  }, []);

  const resetAndClose = useCallback(() => {
    resetState();
    onClose();
  }, [resetState, onClose]);

  const handleSafeClose = useCallback(() => {
    if (isImporting || isExtracting) return;
    if (rows.length > 0 && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    resetAndClose();
  }, [isImporting, isExtracting, rows.length, confirmDiscard, resetAndClose]);

  useEffect(() => { resetState(); }, [companyId, accountId, resetState]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isLocked) return;
    if (file.size > 7.5 * 1024 * 1024) {
      setExtractError(ERROR_MESSAGES.FILE_TOO_LARGE ?? 'El PDF excede el límite máximo permitido (7.5 MB).');
      return;
    }

    const reqKey = activeKeyRef.current;
    const reqCompanyId = companyId;
    setIsExtracting(true);
    setExtractError(null);
    try {
      const base64 = bufferToBase64(await file.arrayBuffer());
      if (activeKeyRef.current !== reqKey) return;
      const res = await bankN1Client.extractBankPdfStatement(reqCompanyId, base64, file.type || 'application/pdf');
      if (activeKeyRef.current !== reqKey) return;
      if (!res.ok || !res.movimientos) {
        setExtractError(
          (res.code && ERROR_MESSAGES[res.code]) ||
            (res.error ? toFriendlyErrorMessage(res.error, 'No se pudo extraer el PDF.') : 'No se pudo extraer el PDF.')
        );
        return;
      }
      setMeta({ banco: res.banco || 'Banco detectado', cuenta: res.cuenta || '—', moneda: res.moneda || 'MXN', periodo: res.periodo || '—' });
      const hydrated = res.movimientos.map((m) => ({
        ...m,
        cargoDraft: m.cargo > 0 ? String(m.cargo) : '',
        abonoDraft: m.abono > 0 ? String(m.abono) : '',
        _rowId: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID() : `pdf-row-${++fallbackCounterRef.current}`
      }));
      setRows(hydrated);
      if (hydrated.length === 0) setExtractError('El lector inteligente de PDF no detectó movimientos bancarios en el archivo.');
    } catch (err: unknown) {
      if (activeKeyRef.current !== reqKey) return;
      setExtractError(toFriendlyErrorMessage(err, 'Error leyendo el estado de cuenta PDF.'));
    } finally {
      if (activeKeyRef.current === reqKey) setIsExtracting(false);
    }
  };

  const updateRow = (rowId: string, field: keyof EditableBankPdfRow, value: string | number) => {
    setRows((prev) => prev.map((row) => (row._rowId === rowId ? { ...row, [field]: value } : row)));
  };

  const updateRowAmount = (rowId: string, kind: 'cargo' | 'abono', raw: string) => {
    const cleaned = sanitizeDecimalInput(raw);
    const num = parseDecimalDraft(cleaned);
    setRows((prev) =>
      prev.map((row) =>
        row._rowId === rowId
          ? { ...row, [kind]: num, [`${kind}Draft`]: cleaned }
          : row
      )
    );
  };

  const handleConfirmImport = async () => {
    if (isLocked || rows.length === 0 || isImporting) return;
    await importLock.runLocked(async () => {
      const reqKey = activeKeyRef.current;
      const targetCompanyId = companyId;
      const targetAccountId = accountId;
      setIsImporting(true);
      try {
        await bankN1Client.importBankPdfLines(
          targetCompanyId,
          targetAccountId,
          rows.map((r) => ({ fecha: r.fecha, referencia: r.referencia, descripcion: r.descripcion, cargoBanco: Number(r.cargo || 0), abonoBanco: Number(r.abono || 0) }))
        );
        onImported(targetCompanyId);
        if (activeKeyRef.current !== reqKey) return;
        toast.success('Movimientos importados desde PDF', `${rows.length} movimientos agregados al estado de cuenta.`);
        resetAndClose();
      } catch (err: unknown) {
        if (activeKeyRef.current !== reqKey) return;
        toast.error(toFriendlyErrorMessage(err, 'Error al guardar los movimientos importados.'));
      } finally {
        if (activeKeyRef.current === reqKey) setIsImporting(false);
      }
    });
  };

  return {
    dialogRef, isOpen, isReadOnlyClient, isLocked, rows, setRows, meta, isExtracting,
    isImporting, extractError, confirmDiscard, setConfirmDiscard, resetAndClose,
    handleSafeClose, handleFileChange, updateRow, updateRowAmount, handleConfirmImport
  };
}

export function BankPdfImportModal(props: BankPdfImportModalProps) {
  const estado = useEstadoCuentaPdf(props);
  return <EstadoCuentaPdfContenido {...estado} />;
}
