import { AlertTriangle, CheckCircle2, FileSpreadsheet, Lock, Upload, X } from 'lucide-react';
import { AlertBanner, Button, EmptyState, InlineConfirm, ModalShell, StatusBadge, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { downloadPolizaImportTemplateCsv } from '../../lib/services/poliza-import-formats';
import type { useImportacionPolizas } from './PolizaImportModal';

export function DialogoImportacionPolizas(estado: ReturnType<typeof useImportacionPolizas>) {
  const {
    isOpen, onClose, currentYear, affectableAccounts, isReadOnlyClient, dialogRef, fileName,
    rawSource, isImporting, isDragOver, setIsDragOver, importedKeys, importErrors,
    confirmDiscard, setConfirmDiscard, isCheckingLocks, preview, handleFileChange,
    handleDropFile, clearSelectedFile, handleSafeClose, pendingValidPolizas,
    handleImportValid, importDisabledReason
  } = estado;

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
