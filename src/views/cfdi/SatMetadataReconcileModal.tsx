import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, FileSearch, FileSpreadsheet, FileWarning, Trash2, Upload
} from 'lucide-react';
import {
  AlertBanner, Button, CopyableChip, EmptyState, KpiCard, ModalShell, SegmentedControl,
  StatusBadge, TableShell, type BadgeTone
} from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { downloadBlobFile, formatCurrency } from '../../lib/formatters';
import {
  buildSatMetadataReconciliationCsv, parseSatMetadataTxt, reconcileSatMetadataWithVault,
  type SatMetadataInvalidLine, type SatMetadataRow, type SatReconciliationStatus
} from '../../shared/sat-metadata-parser';
import type { CfdiDocument, Company } from '../../shared/types';

export interface SatMetadataReconcileModalProps {
  dialogRef?: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  onClose: () => void;
  cfdis: CfdiDocument[];
  company?: Company | null;
}

type CategoryFilter = 'ALL' | SatReconciliationStatus;

const STATUS_BADGE_MAP: Record<SatReconciliationStatus | 'CANCELLED_ABSENT_IN_VAULT', { label: string; tone: BadgeTone }> = {
  MISSING_IN_VAULT: { label: 'Faltante en Bóveda', tone: 'amber' },
  CANCELLED_IN_SAT_LIVE_IN_VAULT: { label: 'Cancelado SAT / Vigente Bóveda', tone: 'red' },
  CANCELLED_ABSENT_IN_VAULT: { label: 'Cancelado SAT (Ausente Bóveda)', tone: 'slate' },
  AMOUNT_MISMATCH: { label: 'Diferencia de Monto', tone: 'orange' },
  MATCHED: { label: 'Cuadrado', tone: 'emerald' }
};

function readTxtFileWithFileReader(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error(`No se pudo leer ${file.name}`));
    reader.readAsText(file, 'utf-8');
  });
}

export function SatMetadataReconcileModal({
  dialogRef, isOpen, onClose, cfdis, company
}: SatMetadataReconcileModalProps) {
  const internalDialogRef = useRef<HTMLDialogElement | null>(null);
  const resolvedDialogRef = dialogRef ?? internalDialogRef;
  const fileInputRef = useRef<HTMLInputElement | null>(null);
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
      toast.error('Error al leer archivo', err instanceof Error ? err.message : 'No se pudo leer el .txt de Metadata SAT.');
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

  return (
    <ModalShell
      dialogRef={resolvedDialogRef} isOpen={isOpen} onClose={onClose} maxWidth="6xl"
      titleId="modal-sat-metadata-reconcile-title"
      icon={<FileSearch className="w-5 h-5" aria-hidden="true" />} iconTone="blue"
      title="Conciliador de Metadata SAT (.txt) vs Bóveda ADD"
      subtitle={
        <span className="inline-flex items-center gap-2 flex-wrap">
          <span>Auditoría de solo lectura contra CFDIs descargados</span>
          {company?.rfc && <StatusBadge tone="slate" shape="tag">{company.rfc}</StatusBadge>}
        </span>
      }
      bodyClassName="space-y-4 scrollable-panel" footerJustify="between"
      footer={
        <>
          <div className="text-xs text-slate-600">
            {loadedFiles.length > 0
              ? `Archivos cargados: ${loadedFiles.join(', ')}`
              : 'Acepta archivos oficiales .txt delimitados por ~ del Portal SAT'}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="md" onClick={onClose}>Cerrar</Button>
            <Button
              variant="export" size="md" disabled={!result || result.findings.length === 0}
              onClick={handleExportCsv} leftIcon={<FileSpreadsheet className="w-4 h-4" aria-hidden="true" />}
            >
              Exportar Hallazgos (.CSV)
            </Button>
          </div>
        </>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
        <div className="text-xs text-slate-700">
          Carga uno o varios archivos <code className="font-mono font-semibold">.txt</code> de Metadata SAT (Emitidos y/o Recibidos) para detectar omisiones, cancelaciones y diferencias de monto.
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef} type="file" accept=".txt,text/plain" multiple
            onChange={(e) => void handleFilesSelected(e)} className="sr-only"
            aria-label="Seleccionar archivos .txt de Metadata SAT"
          />
          {metadataRows.length > 0 && (
            <Button variant="ghost" size="sm" onClick={handleClear} leftIcon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}>
              Limpiar
            </Button>
          )}
          <Button
            variant="primary" size="sm" loading={isReading} onClick={() => fileInputRef.current?.click()}
            leftIcon={<Upload className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            {metadataRows.length > 0 ? 'Agregar otro .txt' : 'Cargar Metadata SAT (.txt)'}
          </Button>
        </div>
      </div>

      {invalidLines.length > 0 && (
        <AlertBanner tone="warning" title="Líneas omitidas al parsear:">
          Se omitieron {invalidLines.length} línea(s) con formato inválido o incompleto en los archivos cargados.
        </AlertBanner>
      )}
      {summary && summary.cancelledWithPoliza > 0 && (
        <AlertBanner tone="danger" title="Alerta de pólizas huérfanas:">
          Hay {summary.cancelledWithPoliza} CFDI(s) cancelado(s) en el SAT que siguen VIGENTES en Bóveda ADD con póliza contable asociada.
        </AlertBanner>
      )}
      {summary && summary.vaultOnlyVigentes > 0 && (
        <AlertBanner tone="info" title="Vigentes en Bóveda fuera del metadata:">
          Existen {summary.vaultOnlyVigentes} comprobante(s) vigentes en Bóveda ADD no incluidos en el rango de los archivos .txt cargados.
        </AlertBanner>
      )}

      {summary ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            <KpiCard
              label="Total Metadata" value={summary.totalMetadata} tone="blue" iconTone="blue"
              icon={<FileSearch className="w-4 h-4" />} active={categoryFilter === 'ALL'}
              onClick={() => setCategoryFilter('ALL')} hint={formatCurrency(summary.totalMontoSat)}
            />
            <KpiCard
              label="Faltantes en Bóveda" value={summary.missingInVault}
              tone={summary.missingInVault > 0 ? 'amber' : 'default'} iconTone="amber"
              icon={<FileWarning className="w-4 h-4" />} active={categoryFilter === 'MISSING_IN_VAULT'}
              onClick={() => setCategoryFilter('MISSING_IN_VAULT')} hint={formatCurrency(summary.totalMontoMissing)}
            />
            <KpiCard
              label="Cancelados en SAT con Vigencia Local" value={summary.cancelledInSatLiveInVault}
              tone={summary.cancelledInSatLiveInVault > 0 ? 'red' : 'default'} iconTone="red"
              icon={<AlertTriangle className="w-4 h-4" />} active={categoryFilter === 'CANCELLED_IN_SAT_LIVE_IN_VAULT'}
              onClick={() => setCategoryFilter('CANCELLED_IN_SAT_LIVE_IN_VAULT')}
              hint={summary.cancelledWithPoliza > 0 ? `${summary.cancelledWithPoliza} con póliza` : 'Sin póliza'}
            />
            <KpiCard
              label="Diferencias de Monto" value={summary.amountMismatch}
              tone={summary.amountMismatch > 0 ? 'amber' : 'default'} iconTone="amber"
              icon={<AlertTriangle className="w-4 h-4" />} active={categoryFilter === 'AMOUNT_MISMATCH'}
              onClick={() => setCategoryFilter('AMOUNT_MISMATCH')}
            />
            <KpiCard
              label="Cuadrados" value={summary.matched} tone="emerald" iconTone="emerald"
              icon={<CheckCircle2 className="w-4 h-4" />} active={categoryFilter === 'MATCHED'}
              onClick={() => setCategoryFilter('MATCHED')}
            />
          </div>

          <SegmentedControl<CategoryFilter>
            ariaLabel="Filtrar hallazgos de conciliación SAT" value={categoryFilter} onChange={setCategoryFilter}
            options={[
              { id: 'ALL', label: 'Todos', count: summary.totalMetadata },
              { id: 'MISSING_IN_VAULT', label: 'Faltantes', count: summary.missingInVault },
              { id: 'CANCELLED_IN_SAT_LIVE_IN_VAULT', label: 'Cancelados SAT', count: summary.cancelledInSatLiveInVault },
              { id: 'AMOUNT_MISMATCH', label: 'Dif. Monto', count: summary.amountMismatch },
              { id: 'MATCHED', label: 'Cuadrados', count: summary.matched }
            ]}
          />

          <TableShell
            caption="Resultados de conciliación Metadata SAT contra Bóveda ADD"
            stickyHeader maxHeightClassName="max-h-[45vh]" isEmpty={visibleFindings.length === 0}
            emptyTitle="Sin comprobantes en esta categoría" emptyDescription="Selecciona otro filtro o carga archivos .txt adicionales."
          >
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                <th className="py-2.5 px-3">Hallazgo</th>
                <th className="py-2.5 px-3">UUID Fiscal</th>
                <th className="py-2.5 px-3">Emisor / Receptor</th>
                <th className="py-2.5 px-3">Emisión / Efecto</th>
                <th className="py-2.5 px-3 text-right">Monto SAT</th>
                <th className="py-2.5 px-3 text-right">Bóveda ADD</th>
                <th className="py-2.5 px-3">Póliza</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {visibleFindings.map((f) => {
                const badge = STATUS_BADGE_MAP[f.status];
                return (
                  <tr key={f.uuid} className="hover:bg-slate-50/80">
                    <td className="py-2 px-3 align-top"><StatusBadge tone={badge.tone}>{badge.label}</StatusBadge></td>
                    <td className="py-2 px-3 align-top">
                      <CopyableChip value={f.uuid} label={`${f.uuid.slice(0, 8)}…${f.uuid.slice(-4)}`} title={f.uuid} ariaLabel={`Copiar UUID ${f.uuid}`} />
                    </td>
                    <td className="py-2 px-3 align-top max-w-[240px]">
                      <div className="font-mono text-[11px] font-semibold text-slate-800">{f.rfcEmisor || '—'}</div>
                      <div className="truncate text-slate-600">{f.nombreEmisor || '—'}</div>
                      <div className="font-mono text-[11px] text-slate-600">Rec: {f.rfcReceptor || '—'}</div>
                    </td>
                    <td className="py-2 px-3 align-top whitespace-nowrap font-mono text-slate-700">
                      <div>{f.fechaEmision.slice(0, 10) || '—'}</div>
                      <div className="text-[11px] text-slate-600">Efecto {f.efectoComprobante} · SAT: {f.estatusSat}</div>
                    </td>
                    <td className="py-2 px-3 align-top text-right font-mono tabular-nums font-semibold text-slate-900">{formatCurrency(f.montoSat)}</td>
                    <td className="py-2 px-3 align-top text-right font-mono tabular-nums">
                      {f.totalVault !== null ? (
                        <div>
                          <span className="text-slate-900">{formatCurrency(f.totalVault)}</span>
                          {f.status === 'AMOUNT_MISMATCH' && <div className="text-[11px] text-orange-700 font-semibold">Dif: {formatCurrency(f.amountDiff)}</div>}
                        </div>
                      ) : <span className="text-slate-600">Ausente</span>}
                    </td>
                    <td className="py-2 px-3 align-top">
                      {f.hasPoliza ? (
                        <StatusBadge tone={f.status === 'CANCELLED_IN_SAT_LIVE_IN_VAULT' ? 'red' : 'blue'}>
                          Con Póliza{f.polizaFolio ? ` (${f.polizaFolio})` : ''}
                        </StatusBadge>
                      ) : <span className="text-slate-600">Sin póliza</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </TableShell>
        </>
      ) : (
        <EmptyState
          variant="dashed" icon={<FileSearch className="w-6 h-6" aria-hidden="true" />}
          title="Sube tu archivo Metadata SAT (.txt)"
          description="Compara en segundos los folios vigentes y cancelados del portal del SAT contra tu Bóveda ADD local."
          actions={
            <Button variant="primary" size="md" onClick={() => fileInputRef.current?.click()} leftIcon={<Upload className="w-4 h-4" aria-hidden="true" />}>
              Seleccionar archivo .txt
            </Button>
          }
        />
      )}
    </ModalShell>
  );
}
