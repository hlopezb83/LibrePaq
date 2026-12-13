import { useEffect, useRef, useState } from 'react';
import { Download, Lock, Plus, Printer, SlidersHorizontal } from 'lucide-react';
import { Button, DropdownMenu, InlineConfirm, Kbd } from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { buildPolizasToolsMenuItems } from './PolizasToolsMenuItems';

export interface PolizasHeaderActionsProps {
  currentYear?: number;
  currentPeriod?: number;
  isPeriodLocked: boolean;
  isPeriod13Locked?: boolean;
  isReadOnlyClient?: boolean;
  canManageFiscalConfig?: boolean;
  isCloseYearPending: boolean;
  hasPolizasToExport?: boolean;
  onNewPoliza: () => void;
  onOpenTemplatesModal?: () => void;
  onOpenImportModal?: () => void;
  onOpenAsambleaModal?: () => void;
  onOpenPedimentoModal?: () => void;
  onExportCsv: () => void;
  onPrintPdf?: () => void;
  onCloseYear: () => void | Promise<unknown>;
}

export function PolizasHeaderActions({
  currentYear = 2026,
  currentPeriod,
  isPeriodLocked,
  isPeriod13Locked = false,
  isReadOnlyClient = false,
  canManageFiscalConfig: canManageFiscalConfigProp,
  isCloseYearPending,
  hasPolizasToExport = true,
  onNewPoliza,
  onOpenTemplatesModal,
  onOpenImportModal,
  onOpenAsambleaModal,
  onOpenPedimentoModal,
  onExportCsv,
  onPrintPdf,
  onCloseYear
}: PolizasHeaderActionsProps) {
  const companyCtx = useOptionalCompany();
  const canManageFiscal = canManageFiscalConfigProp ?? (companyCtx ? companyCtx.canManageFiscalConfig : !isReadOnlyClient);
  const [confirmCloseYear, setConfirmCloseYear] = useState(false);
  const closeYearLock = useSubmitLock();
  const wasClosePendingRef = useRef(false);
  useEffect(() => {
    if (wasClosePendingRef.current && !isCloseYearPending) {
      setConfirmCloseYear(false);
    }
    wasClosePendingRef.current = isCloseYearPending;
  }, [isCloseYearPending]);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 639px)').matches
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const isCloseYearBlocked = isPeriod13Locked || isReadOnlyClient || !canManageFiscal;

  const printTooltip = hasPolizasToExport
    ? 'Imprimir o exportar pólizas visibles a PDF formal'
    : 'No hay pólizas visibles para imprimir';

  const menuItems = buildPolizasToolsMenuItems({
    currentYear,
    currentPeriod,
    isReadOnlyClient,
    isWriteBlocked,
    isCloseYearBlocked,
    isCloseYearPending,
    hasPolizasToExport,
    includeMobileActions: isMobileViewport,
    onExportCsv,
    onPrintPdf,
    onOpenTemplatesModal,
    onOpenImportModal,
    onOpenAsambleaModal,
    onOpenPedimentoModal,
    onRequestCloseYear: () => {
      if (!isCloseYearBlocked) setConfirmCloseYear(true);
    }
  });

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
          leftIcon={<Printer className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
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
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Plus className="w-3.5 h-3.5 text-blue-100 shrink-0" aria-hidden="true" />
            )
          }
        >
          <span className="sm:hidden">Nueva póliza</span>
          <span className="hidden sm:inline">Capturar Nueva Póliza</span>
          {!isWriteBlocked && (
            <span className="hidden sm:inline-flex">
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
