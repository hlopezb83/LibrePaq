import { Download, ExternalLink, FileSpreadsheet, ShieldAlert, ShieldCheck, Upload } from 'lucide-react';
import { Button, ModalShell, StatusBadge } from '../../components/ui';
import { Importar69BStatusPanels } from './Importar69BStatusPanels';
import type { useImportarLista69B } from './Importar69BModal';

export function Lista69BContenido(estado: NonNullable<ReturnType<typeof useImportarLista69B>>) {
  const {
    isOpen, onClose, isSuperAdmin, fileInputRef, dialogRef, parseResult, parseError,
    isProcessing, isDragging, syncProgress, fileName, isSyncing, isBusy, currentDbSize,
    handleFileChange, handleDragOver, handleDragLeave, handleDrop, handleApply
  } = estado;

  const syncPct = syncProgress && syncProgress.total > 0
    ? Math.min(100, Math.round((syncProgress.done / syncProgress.total) * 100))
    : 0;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={() => { if (!isBusy) onClose(); }}
      busy={isBusy}
      title="Padrón Oficial Lista Negra SAT (Art. 69-B CFF)"
      subtitle="Actualiza la base completa de contribuyentes no localizados, presuntos y definitivos"
      icon={<ShieldAlert className="w-5 h-5" aria-hidden="true" />}
      iconTone="red"
      titleId="modal-69b-title"
      maxWidth="xl"
      closeLabel="Cerrar modal de Lista Negra 69-B"
      bodyClassName="space-y-4 text-xs"
      footerJustify="between"
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => { if (!isBusy) onClose(); }}
            disabled={isBusy}
            title={isSyncing ? 'Sincronización en curso' : isProcessing ? 'Procesando archivo CSV...' : 'Cancelar importación'}
          >
            Cancelar
          </Button>
          <Button
            variant="primary"
            loading={isSyncing}
            disabled={!parseResult || parseResult.total === 0}
            title={
              isSyncing
                ? 'Sincronizando padrón 69-B...'
                : !parseResult || parseResult.total === 0
                  ? 'Selecciona un archivo CSV válido del SAT primero'
                  : isSuperAdmin
                    ? 'Guardar padrón 69-B y sincronizar con la nube'
                    : 'Cargar padrón 69-B para verificación en este navegador'
            }
            onClick={() => void handleApply()}
            leftIcon={<ShieldCheck className="w-4 h-4" aria-hidden="true" />}
          >
            {isSyncing
              ? 'Sincronizando con nube...'
              : isSuperAdmin
                ? `Aplicar y Sincronizar (${parseResult ? parseResult.total.toLocaleString() : 0} RFCs)`
                : `Cargar en este navegador (${parseResult ? parseResult.total.toLocaleString() : 0} RFCs)`}
          </Button>
        </>
      }
    >
      <div className="bg-blue-50/70 border border-blue-200 p-3.5 rounded-xl space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-blue-900">Base Activa en LibrePaq:</span>
          <StatusBadge tone="blue" shape="tag" className="tabular-nums">
            {currentDbSize.toLocaleString()} RFCs en lista negra
          </StatusBadge>
        </div>
        <p className="text-blue-700 text-[11px] leading-relaxed">
          {isSuperAdmin
            ? 'El SAT publica periódicamente el archivo oficial Listado_Completo_69-B.csv. Al importarlo, LibrePaq sincroniza el padrón global en la nube en lotes de 1,000 RFCs y audita automáticamente los CFDIs y proveedores.'
            : 'El padrón global en la nube es administrado centralmente por LibrePaq. Al importar el archivo oficial Listado_Completo_69-B.csv del SAT, actualizarás la verificación local de proveedores y CFDIs en este navegador.'}
        </p>
        <a
          href="https://omawww.sat.gob.mx/cifras_sat/Documents/Listado_Completo_69-B.csv"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-semibold text-blue-800 hover:text-blue-950 underline text-[11px]"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Descargar archivo oficial más reciente del portal del SAT (abre en nueva pestaña)</span>
          <ExternalLink className="w-3 h-3" aria-hidden="true" />
        </a>
      </div>

      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`border-2 border-dashed rounded-xl p-5 text-center transition-colors ${
          isDragging ? 'border-blue-600 bg-blue-50/70' : 'border-slate-300 bg-slate-50 hover:bg-slate-100/70'
        }`}
      >
        <FileSpreadsheet className="w-8 h-8 mx-auto text-slate-600 mb-2" aria-hidden="true" />
        <label
          htmlFor="csv-69b-upload"
          title={isBusy ? 'Procesamiento en progreso' : 'Seleccionar o arrastrar Listado_Completo_69-B.csv'}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-700 hover:bg-blue-800 focus-within:outline-2 focus-within:outline-blue-600 focus-within:outline-offset-2 text-white mb-1 ${
            isBusy ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
          }`}
        >
          <input
            id="csv-69b-upload"
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            disabled={isBusy}
            onChange={handleFileChange}
            className="visually-hidden"
          />
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Seleccionar archivo Listado_Completo_69-B.csv</span>
        </label>
        <p className="text-[11px] text-slate-600">
          {fileName ? `Archivo: ${fileName}` : 'Arrastra aquí el archivo CSV del SAT o selecciónalo manualmente'}
        </p>
      </div>

      <Importar69BStatusPanels
        parseError={parseError}
        isProcessing={isProcessing}
        syncProgress={syncProgress}
        syncPct={syncPct}
        parseResult={parseResult}
      />
    </ModalShell>
  );
}
