import { AlertTriangle, FileText, Loader2, Sparkles, Trash2, UploadCloud } from 'lucide-react';
import { AlertBanner, Button, IconButton, InlineConfirm, Input, ModalShell, StatusBadge, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { useEstadoCuentaPdf } from './BankPdfImportModal';
import { getRowWarning } from './bancoPdfValidacion';

export function EstadoCuentaPdfContenido(estado: ReturnType<typeof useEstadoCuentaPdf>) {
  const {
    dialogRef, isOpen, isReadOnlyClient, isLocked, rows, setRows, meta, isExtracting,
    isImporting, extractError, confirmDiscard, setConfirmDiscard, resetAndClose,
    handleSafeClose, handleFileChange, updateRow, updateRowAmount, handleConfirmImport
  } = estado;

  const totalCargos = rows.reduce((sum, r) => sum + Number(r.cargo || 0), 0);
  const totalAbonos = rows.reduce((sum, r) => sum + Number(r.abono || 0), 0);
  const warningCount = rows.filter((r) => getRowWarning(r).any).length;
  const lockReason = isReadOnlyClient ? 'Modo solo lectura' : 'Periodo bloqueado ante el SAT';

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={handleSafeClose}
      deferClose={true}
      busy={isImporting || isExtracting}
      title="Importar Estado de Cuenta PDF"
      subtitle="Extrae movimientos con el lector inteligente de PDF, revisa o edita antes de guardar"
      icon={<Sparkles className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      titleId="modal-bank-pdf-title"
      maxWidth="4xl"
      closeLabel="Cerrar modal"
      bodyClassName="space-y-4 scrollable-panel"
      footer={
        <>
          <Button variant="secondary" onClick={handleSafeClose} disabled={isImporting || isExtracting}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            loading={isImporting}
            disabled={isLocked || rows.length === 0 || warningCount > 0}
            title={
              isLocked
                ? lockReason
                : rows.length === 0
                  ? 'Selecciona un archivo PDF con movimientos primero'
                  : warningCount > 0
                    ? 'Corrige o descarta las filas con advertencia antes de importar'
                    : 'Guardar los movimientos detectados en el estado de cuenta bancario'
            }
            onClick={() => void handleConfirmImport()}
          >
            {isImporting ? 'Importando...' : `Confirmar Importación (${rows.length})`}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
        <label
          htmlFor="bank-pdf-file-input"
          title={isLocked ? lockReason : 'Seleccionar archivo PDF del estado de cuenta bancario (máx. 7.5 MB)'}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition focus-within:outline-2 focus-within:outline-blue-600 focus-within:outline-offset-2 ${
            isExtracting || isLocked
              ? 'opacity-50 cursor-not-allowed bg-slate-100 text-slate-600 border-slate-200'
              : 'bg-blue-700 hover:bg-blue-800 text-white border-blue-700 cursor-pointer shadow-xs'
          }`}
        >
          <input id="bank-pdf-file-input" type="file" accept="application/pdf,.pdf" disabled={isExtracting || isLocked} onChange={(e) => void handleFileChange(e)} className="visually-hidden" />
          {isExtracting ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <UploadCloud className="w-4 h-4" aria-hidden="true" />}
          <span>{isExtracting ? 'Analizando PDF...' : 'Seleccionar PDF Bancario'}</span>
        </label>

        {meta && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-700">
            <span className="px-2 py-1 rounded-lg bg-white border border-slate-200">
              <FileText className="w-3 h-3 inline mr-1 text-blue-700" aria-hidden="true" />{meta.banco}
            </span>
            <span className="px-2 py-1 rounded-lg bg-white border border-slate-200">Cta: {meta.cuenta}</span>
            <span className="px-2 py-1 rounded-lg bg-white border border-slate-200">{meta.moneda} · {meta.periodo}</span>
          </div>
        )}
      </div>

      <div role="status" aria-live="polite" className="sr-only">
        {isExtracting ? 'Analizando estado de cuenta PDF...' : rows.length > 0 ? `${rows.length} movimientos detectados en el estado de cuenta PDF.` : ''}
      </div>

      {extractError && <AlertBanner tone="danger">{extractError}</AlertBanner>}

      {rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <div><span className="text-slate-600">Movimientos: </span><strong className="font-mono text-slate-900">{rows.length}</strong></div>
              <div><span className="text-slate-600">Total Cargos: </span><strong className="font-mono text-slate-900 tabular-nums">{formatCurrency(totalCargos)}</strong></div>
              <div><span className="text-slate-600">Total Abonos: </span><strong className="font-mono text-slate-900 tabular-nums">{formatCurrency(totalAbonos)}</strong></div>
            </div>
            {warningCount > 0 && (
              <StatusBadge tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />}>
                {warningCount} {warningCount === 1 ? 'fila por revisar' : 'filas por revisar'}
              </StatusBadge>
            )}
          </div>

          {warningCount > 0 && (
            <AlertBanner tone="warning">
              Hay <strong>{warningCount}</strong> {warningCount === 1 ? 'movimiento con fecha faltante o importes en $0.00/duplicados' : 'movimientos con fecha faltante o importes en $0.00/duplicados'}. Revísalos antes de confirmar la importación.
            </AlertBanner>
          )}

          <TableShell
            caption="Movimientos extraídos del estado de cuenta bancario PDF"
            stickyHeader
            maxHeightClassName="max-h-[340px]"
            className="border border-slate-200 rounded-xl scrollable-panel"
            tableClassName="text-xs"
          >
            <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600 z-10">
              <tr>
                <th scope="col" className="py-2 px-2.5 min-w-[130px]">Fecha</th>
                <th scope="col" className="py-2 px-2.5 min-w-[130px]">Referencia</th>
                <th scope="col" className="py-2 px-2.5 min-w-[200px]">Descripción</th>
                <th scope="col" className="py-2 px-2.5 min-w-[130px] text-right">Cargo $</th>
                <th scope="col" className="py-2 px-2.5 min-w-[130px] text-right">Abono $</th>
                <th scope="col" className="py-2 px-2.5 min-w-[56px] text-center">Quitar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rows.map((row, idx) => {
                const warn = getRowWarning(row);
                const amountWarnTitle = warn.zeroBoth ? 'Cargo y Abono en $0.00' : warn.bothPositive ? 'Solo Cargo o Abono debe ser mayor a $0.00' : undefined;
                const amountCls = warn.zeroBoth || warn.bothPositive ? 'border-amber-500 ring-1 ring-amber-400' : '';
                return (
                  <tr
                    key={row._rowId}
                    aria-label={`Movimiento PDF fila ${idx + 1}: ${row.descripcion || row.referencia || 'sin descripción'}`}
                    className={`erp-virtual-row ${warn.any ? 'bg-amber-50/70 hover:bg-amber-50' : 'hover:bg-slate-50'}`}
                  >
                    <td className="p-1.5">
                      <Input size="sm" type="date" value={row.fecha} onChange={(e) => updateRow(row._rowId, 'fecha', e.target.value)} aria-label={`Fecha fila ${idx + 1}`} title={warn.missingDate ? 'Falta fecha válida' : undefined} className={`font-mono ${warn.missingDate ? 'border-amber-500 ring-1 ring-amber-400' : ''}`} />
                    </td>
                    <td className="p-1.5">
                      <Input size="sm" type="text" value={row.referencia} onChange={(e) => updateRow(row._rowId, 'referencia', e.target.value)} aria-label={`Referencia fila ${idx + 1}`} className="font-mono" />
                    </td>
                    <td className="p-1.5">
                      <Input size="sm" type="text" value={row.descripcion} onChange={(e) => updateRow(row._rowId, 'descripcion', e.target.value)} aria-label={`Descripción fila ${idx + 1}`} />
                    </td>
                    <td className="p-1.5">
                      <Input size="sm" type="text" inputMode="decimal" placeholder="0.00" value={row.cargoDraft} onChange={(e) => updateRowAmount(row._rowId, 'cargo', e.target.value)} aria-label={`Cargo fila ${idx + 1}`} title={amountWarnTitle} className={`font-mono text-right tabular-nums ${amountCls}`} />
                    </td>
                    <td className="p-1.5">
                      <Input size="sm" type="text" inputMode="decimal" placeholder="0.00" value={row.abonoDraft} onChange={(e) => updateRowAmount(row._rowId, 'abono', e.target.value)} aria-label={`Abono fila ${idx + 1}`} title={amountWarnTitle} className={`font-mono text-right tabular-nums ${amountCls}`} />
                    </td>
                    <td className="p-1.5 text-center">
                      <IconButton
                        size="sm"
                        variant="ghost"
                        onClick={() => setRows((prev) => prev.filter((r) => r._rowId !== row._rowId))}
                        ariaLabel={`Descartar fila ${idx + 1}`}
                        className="text-slate-600 hover:text-red-700 hover:bg-red-50"
                        icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </TableShell>
        </>
      )}

      {confirmDiscard && (
        <InlineConfirm
          tone="warning"
          message={`Tienes ${rows.length} movimientos extraídos sin importar. ¿Descartarlos y cerrar?`}
          cancelLabel="Seguir revisando"
          confirmLabel="Descartar y cerrar"
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={resetAndClose}
          className="w-full justify-between"
        />
      )}
    </ModalShell>
  );
}
