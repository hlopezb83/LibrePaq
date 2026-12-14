import { AlertTriangle, CheckCircle2, FileSearch, FileSpreadsheet, FileWarning, Trash2, Upload } from 'lucide-react';
import { AlertBanner, Button, EmptyState, KpiCard, ModalShell, SegmentedControl, StatusBadge, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { SatMetadataFindingRow } from './SatMetadataFindingRow';
import type { useConciliarMetadatos } from './SatMetadataReconcileModal';
import type { CategoryFilter } from './SatMetadataReconcileModal';

export function ConciliarMetadatosContenido(estado: ReturnType<typeof useConciliarMetadatos>) {
  const {
    isOpen, onClose, company, resolvedDialogRef, fileInputRef, tableScrollRef, loadedFiles,
    metadataRows, invalidLines, categoryFilter, setCategoryFilter, isReading, result,
    visibleFindings, shouldVirtualize, virtualRows, paddingTop, paddingBottom,
    handleFilesSelected, handleClear, handleExportCsv, summary
  } = estado;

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
              icon={<FileSearch className="w-4 h-4" aria-hidden="true" />} active={categoryFilter === 'ALL'}
              onClick={() => setCategoryFilter('ALL')} hint={formatCurrency(summary.totalMontoSat)}
            />
            <KpiCard
              label="Faltantes en Bóveda" value={summary.missingInVault}
              tone={summary.missingInVault > 0 ? 'amber' : 'default'} iconTone="amber"
              icon={<FileWarning className="w-4 h-4" aria-hidden="true" />} active={categoryFilter === 'MISSING_IN_VAULT'}
              onClick={() => setCategoryFilter('MISSING_IN_VAULT')} hint={formatCurrency(summary.totalMontoMissing)}
            />
            <KpiCard
              label="Cancelados en SAT con Vigencia Local" value={summary.cancelledInSatLiveInVault}
              tone={summary.cancelledInSatLiveInVault > 0 ? 'red' : 'default'} iconTone="red"
              icon={<AlertTriangle className="w-4 h-4" aria-hidden="true" />} active={categoryFilter === 'CANCELLED_IN_SAT_LIVE_IN_VAULT'}
              onClick={() => setCategoryFilter('CANCELLED_IN_SAT_LIVE_IN_VAULT')}
              hint={summary.cancelledWithPoliza > 0 ? `${summary.cancelledWithPoliza} con póliza` : 'Sin póliza'}
            />
            <KpiCard
              label="Diferencias de Monto" value={summary.amountMismatch}
              tone={summary.amountMismatch > 0 ? 'amber' : 'default'} iconTone="amber"
              icon={<AlertTriangle className="w-4 h-4" aria-hidden="true" />} active={categoryFilter === 'AMOUNT_MISMATCH'}
              onClick={() => setCategoryFilter('AMOUNT_MISMATCH')}
            />
            <KpiCard
              label="Cuadrados" value={summary.matched} tone="emerald" iconTone="emerald"
              icon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />} active={categoryFilter === 'MATCHED'}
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
            scrollContainerRef={tableScrollRef}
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
              {shouldVirtualize && virtualRows.length > 0 ? (
                <>
                  {paddingTop > 0 && (
                    <tr aria-hidden="true"><td colSpan={7} style={{ height: `${paddingTop}px`, padding: 0, border: 0 }} /></tr>
                  )}
                  {virtualRows.map((vRow) => {
                    const f = visibleFindings[vRow.index];
                    return f ? <SatMetadataFindingRow key={f.uuid} finding={f} /> : null;
                  })}
                  {paddingBottom > 0 && (
                    <tr aria-hidden="true"><td colSpan={7} style={{ height: `${paddingBottom}px`, padding: 0, border: 0 }} /></tr>
                  )}
                </>
              ) : (
                visibleFindings.map((f) => <SatMetadataFindingRow key={f.uuid} finding={f} />)
              )}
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
