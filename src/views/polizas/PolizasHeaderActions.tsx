import { useEffect, useRef, useState } from 'react';
import { useOptionalCompany } from '../../context/CompanyContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { buildPolizasToolsMenuItems } from './PolizasToolsMenuItems';
import { AccionesListado } from './AccionesListado';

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

export function useAccionesListado({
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

  return {
    currentYear, isPeriodLocked, isReadOnlyClient, isCloseYearPending, hasPolizasToExport,
    onNewPoliza, onExportCsv, onPrintPdf, onCloseYear, confirmCloseYear, setConfirmCloseYear,
    closeYearLock, isWriteBlocked, isCloseYearBlocked, printTooltip, menuItems
  };
}

export function PolizasHeaderActions(props: PolizasHeaderActionsProps) {
  const estado = useAccionesListado(props);
  return <AccionesListado {...estado} />;
}
