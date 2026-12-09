import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Lock, Upload, X } from 'lucide-react';
import { AlertBanner, Button, EmptyState, InlineConfirm, ModalShell, StatusBadge, TableShell } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { POLIZA_INVALIDATION_SCOPES } from './usePolizasMutations';
import { usePolizaImportPeriodLocks } from './usePolizasDataQueries';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { Account } from '../../shared/types';
import { downloadPolizaImportTemplateCsv, executePolizaImportBatch } from '../../lib/services/poliza-import-formats';
import { buildPolizaImportPreview, type PolizaImportPreview } from '../../lib/services/poliza-import-parser';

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

export function PolizaImportModal({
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

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={handleSafeClose}
      usePortal
      busy={isImporting}
      deferClose={Boolean(rawSource)}
      maxWidth="5xl"
      titleId="poliza-import-modal-title"
      closeLabel="Cerrar importador de pólizas"
      icon={<Upload className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title="Importador de Pólizas (CSV / Excel .XLSX / CONTPAQi TXT)"
      subtitle="Vista previa con validación de partida doble, catálogo afectable y candados de periodo."
      bodyClassName="space-y-4 scrollable-panel text-xs"
      footer={
        confirmDiscard ? (
          <InlineConfirm
            tone="danger"
            message="¿Descartar el archivo previsualizado sin importar?"
            confirmLabel="Sí, descartar"
            cancelLabel="Seguir revisando"
            ariaLabel="Confirmar descarte de vista previa de importación"
            onCancel={() => setConfirmDiscard(false)}
            onConfirm={() => {
              clearSelectedFile();
              onClose();
            }}
          />
        ) : (
          <>
            <Button variant="secondary" onClick={handleSafeClose} disabled={isImporting}>Cancelar</Button>
            <Button
              variant="primary"
              loading={isImporting}
              disabled={isReadOnlyClient || isImporting || isCheckingLocks || !preview || pendingValidPolizas.length === 0}
              title={importDisabledReason}
              onClick={() => void handleImportValid()}
            >
              {isImporting
                ? 'Importando...'
                : isCheckingLocks
                  ? 'Verificando periodos...'
                  : `Importar ${pendingValidPolizas.length} Póliza(s) Válida(s)`}
            </Button>
          </>
        )
      }
    >
      {isReadOnlyClient && (
        <AlertBanner tone="info">Modo solo lectura: puedes previsualizar archivos pero no importar pólizas.</AlertBanner>
      )}

      <div
        onDragOver={(e) => { e.preventDefault(); if (!isImporting) setIsDragOver(true); }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={(e) => void handleDropFile(e)}
        className={`flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border transition-colors ${isDragOver ? 'border-blue-500 bg-blue-50/70' : 'border-slate-200 bg-slate-50/70'}`}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <label htmlFor="poliza-import-file" className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-semibold cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-600 transition-colors max-w-full ${isImporting ? 'opacity-50 pointer-events-none' : ''}`}>
            <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{fileName ? `Archivo: ${fileName}` : 'Seleccionar o soltar CSV / XLSX / TXT / PL.xml'}</span>
            <input id="poliza-import-file" type="file" accept=".csv,.xlsx,.txt,.xml" disabled={isImporting} onChange={(e) => void handleFileChange(e)} className="visually-hidden" />
          </label>
          {rawSource && (
            <Button variant="ghost" size="sm" disabled={isImporting} onClick={clearSelectedFile} title="Quitar archivo seleccionado" leftIcon={<X className="w-3.5 h-3.5" aria-hidden="true" />}>
              Limpiar
            </Button>
          )}
        </div>
        <Button
          variant="secondary"
          size="sm"
          leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />}
          onClick={() => downloadPolizaImportTemplateCsv(currentYear, affectableAccounts)}
        >
          Descargar Plantilla CSV
        </Button>
      </div>

      {importErrors.length > 0 && (
        <AlertBanner tone="danger" title="Errores durante la importación (las pólizas ya importadas se omiten al reintentar)">
          {importErrors.join(' · ')}
        </AlertBanner>
      )}

      {preview && preview.globalErrors.length > 0 && (
        <AlertBanner tone="danger">{preview.globalErrors.join(' · ')}</AlertBanner>
      )}

      {preview && preview.globalWarnings.length > 0 && (
        <AlertBanner tone="warning" title="Alertas de folios / fusión en el archivo">
          {preview.globalWarnings.join(' · ')}
        </AlertBanner>
      )}

      {preview && (
        <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-2">
          <StatusBadge tone="emerald">Válidas: {preview.validCount}</StatusBadge>
          {preview.lockedCount > 0 && <StatusBadge tone="red">Periodo bloqueado: {preview.lockedCount}</StatusBadge>}
          {preview.unbalancedCount > 0 && <StatusBadge tone="amber">Descuadradas: {preview.unbalancedCount}</StatusBadge>}
          {preview.accountErrorCount > 0 && <StatusBadge tone="red">Cuenta inválida: {preview.accountErrorCount}</StatusBadge>}
        </div>
      )}

      {!preview ? (
        <div
          onDragOver={(e) => { e.preventDefault(); if (!isImporting) setIsDragOver(true); }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => void handleDropFile(e)}
          className={`rounded-xl transition-colors ${isDragOver ? 'ring-2 ring-blue-500 bg-blue-50/40' : ''}`}
        >
          <EmptyState
            variant="dashed"
            tone={isDragOver ? 'blue' : 'slate'}
            icon={<Upload className="w-5 h-5" aria-hidden="true" />}
            title={isDragOver ? 'Suelta el archivo aquí para previsualizar' : 'Selecciona o arrastra un archivo para previsualizar'}
            description="Soporta CSV, Excel (.xlsx) y layout CONTPAQi TXT (registros P/M). Columna opcional Periodo (1..13; 13 = Ajuste/Cierre Anual) o indicador P13/CIERRE en el registro P."
          />
        </div>
      ) : (
        <TableShell
          caption="Vista previa de pólizas detectadas en el archivo a importar"
          stickyHeader
          className="rounded-xl border border-slate-200"
          tableClassName="text-xs"
        >
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
              <th scope="col" className="py-2 px-3">Fecha</th>
              <th scope="col" className="py-2 px-3">Tipo</th>
              <th scope="col" className="py-2 px-3">Concepto</th>
              <th scope="col" className="py-2 px-3 text-right">Partidas</th>
              <th scope="col" className="py-2 px-3 text-right">Cargos</th>
              <th scope="col" className="py-2 px-3 text-right">Abonos</th>
              <th scope="col" className="py-2 px-3">Validación</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {preview.polizas.map((pol) => (
              <tr key={pol.key} className={`erp-virtual-row ${pol.canImport ? '' : 'bg-red-50/40'}`}>
                <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap">{pol.fecha}</td>
                <td className="py-2 px-3"><StatusBadge tone="slate" shape="tag">{pol.tipo}</StatusBadge></td>
                <td title={pol.concepto} className="py-2 px-3 max-w-xs truncate">{pol.concepto}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">{pol.movements.length}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">{formatCurrency(pol.totalCargos)}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">{formatCurrency(pol.totalAbonos)}</td>
                <td className="py-2 px-3 space-y-1">
                  {importedKeys.has(pol.key) ? (
                    <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>Importada</StatusBadge>
                  ) : pol.canImport ? (
                    <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>Lista</StatusBadge>
                  ) : (
                    <StatusBadge
                      tone="red"
                      className="whitespace-normal! text-left"
                      icon={pol.isPeriodLocked ? <Lock className="w-3 h-3 shrink-0" aria-hidden="true" /> : <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />}
                    >
                      {pol.errors.join(' · ')}
                    </StatusBadge>
                  )}
                  {pol.warnings.length > 0 && (
                    <div className="text-[11px] font-semibold text-amber-800">{pol.warnings.join(' · ')}</div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}
    </ModalShell>
  );
}
