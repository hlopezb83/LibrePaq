import { Download, Lock, Plus, Printer, SlidersHorizontal } from 'lucide-react';
import { Button, DropdownMenu, InlineConfirm, Kbd } from '../../components/ui';
import type { useAccionesListado } from './PolizasHeaderActions';
import { c192, c23, c24 } from '../../components/ui/cls';

export function AccionesListado(estado: ReturnType<typeof useAccionesListado>) {
  const {
    currentYear, isPeriodLocked, isReadOnlyClient, isCloseYearPending, hasPolizasToExport,
    onNewPoliza, onExportCsv, onPrintPdf, onCloseYear, confirmCloseYear, setConfirmCloseYear,
    closeYearLock, isWriteBlocked, isCloseYearBlocked, printTooltip, menuItems
  } = estado;

  return (
    <div className="flex flex-wrap items-center gap-2 shrink-0 no-print w-full lg:w-auto">
      <div className="hidden sm:flex items-center gap-2">
        <Button
          variant="export"
          size="md"
          disabled={!hasPolizasToExport}
          onClick={onExportCsv}
          title={hasPolizasToExport ? 'Exportar pólizas visibles a CSV' : 'No hay pólizas visibles para exportar'}
          leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          Exportar Excel (.CSV)
        </Button>

        <Button
          variant="secondary"
          size="md"
          disabled={!hasPolizasToExport}
          title={printTooltip}
          onClick={() => (onPrintPdf ? onPrintPdf() : window.print())}
          leftIcon={<Printer className={c24} aria-hidden="true" />}
        >
          Imprimir / PDF
        </Button>
      </div>

      <div className="flex flex-nowrap sm:flex-wrap items-center justify-between sm:justify-start gap-2 w-full sm:w-auto">
        <Button
          variant="primary"
          size="md"
          disabled={isWriteBlocked}
          onClick={onNewPoliza}
          title={
            isReadOnlyClient
              ? 'Modo solo lectura'
              : isPeriodLocked
              ? 'Periodo fiscal bloqueado ante el SAT'
              : 'Capturar nueva póliza contable (Atajo: Alt+N o Insert)'
          }
          className="flex-1 sm:flex-initial min-w-0 order-1 sm:order-3"
          leftIcon={
            isWriteBlocked ? (
              <Lock className={c23} aria-hidden="true" />
            ) : (
              <Plus className="w-3.5 h-3.5 text-blue-100 shrink-0" aria-hidden="true" />
            )
          }
        >
          <span className="sm:hidden">Nueva póliza</span>
          <span className="hidden sm:inline">Capturar Nueva Póliza</span>
          {!isWriteBlocked && (
            <span className={c192}>
              <Kbd
                tone="dark"
                className="bg-blue-800! text-blue-100! border-blue-400/50! text-[11px]!"
              >
                Alt+N
              </Kbd>
            </span>
          )}
        </Button>

        <div className="order-2 sm:order-2 shrink-0">
          <DropdownMenu
            triggerVariant="secondary"
            triggerSize="md"
            triggerAriaLabel="Más acciones y herramientas fiscales de pólizas"
            triggerIcon={<SlidersHorizontal className="w-3.5 h-3.5 text-slate-600 sm:hidden" aria-hidden="true" />}
            triggerLabel={
              <>
                <span className="sm:hidden">Acciones</span>
                <span className="hidden sm:inline">Herramientas</span>
              </>
            }
            popoverAriaLabel="Herramientas y acciones fiscales de pólizas"
            popoverClassName="w-64"
            items={menuItems}
          />
        </div>
      </div>

      {confirmCloseYear && (
        <InlineConfirm
          tone="warning"
          message={`¿Generar cierre anual ${currentYear} (Mes 13)?`}
          confirmLabel={isCloseYearPending ? 'Generando...' : 'Confirmar cierre'}
          cancelLabel="Cancelar"
          busy={isCloseYearPending || isCloseYearBlocked}
          ariaLabel={`Confirmar cierre anual ${currentYear}`}
          onCancel={() => {
            if (!isCloseYearPending) setConfirmCloseYear(false);
          }}
          onConfirm={() => {
            if (isCloseYearPending || isCloseYearBlocked) return;
            void closeYearLock.runLocked(async () => {
              try {
                await onCloseYear();
              } finally {
                setConfirmCloseYear(false);
              }
            });
          }}
        />
      )}
    </div>
  );
}
