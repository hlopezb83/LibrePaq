import { useCallback, useEffect, useRef, useState } from 'react';
import type { FinancialStatementsResponse } from '../shared/types';
import { useUIModal } from '../context/UIModalContext';
import { useCompany } from '../context/CompanyContext';
import { usePersonal605Mode } from '../lib/regime-605-mode';
import { DeclaracionAnual605View } from './reportes/DeclaracionAnual605View';
import { PARTNER_ALLOWED_REPORT_TABS, type ReportTabId } from './reportes/ReportesHeaderBar';
import { useReportesManager } from './reportes/useReportesManager';
import { EstadoDeReportes } from './EstadoDeReportes';

export function ReportesView() {
  const { activeCompany } = useCompany();
  return usePersonal605Mode(activeCompany).isPersonal605Active ? <DeclaracionAnual605View /> : <ReportesFullView />;
}

export function useVistaReportes() {
  const { activeCompanyId } = useCompany();
  const { openLedger, openDeliverables } = useUIModal();
  const {
    activeTab,
    isReadOnlyClient,
    setActiveTab,
    isDossierRequested,
    consumeDossierParam,
    satXmlType,
    setSatXmlType,
    anexo24Options,
    setAnexo24Options,
    data,
    prevReports,
    isLoadingPrevReports,
    isLoading,
    isError,
    error,
    refetch,
    isPeriodLocked,
    satXmlData,
    isLoadingXml,
    isErrorXml,
    xmlError,
    refetchXml,
    cancelledCfdisWithPoliza,
    setBalanzaExportOptions,
    setResultadosExportContext,
    handleDownloadXml,
    handleExportBalanzaCsv
  } = useReportesManager();

  const hasAutoOpenedDossierRef = useRef(false);
  useEffect(() => {
    if (!isDossierRequested) {
      hasAutoOpenedDossierRef.current = false;
      return;
    }
    if (hasAutoOpenedDossierRef.current) return;
    hasAutoOpenedDossierRef.current = true;
    setActiveTab('ENTREGABLES');
    openDeliverables('DOSSIER');
    consumeDossierParam();
  }, [isDossierRequested, setActiveTab, openDeliverables, consumeDossierParam]);

  const [isAnualDirty, setIsAnualDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<ReportTabId | null>(null);
  const [resultadosViewMode, setResultadosViewMode] = useState<'7COL' | '12COL'>('7COL');

  const safeActiveTab =
    isReadOnlyClient && !PARTNER_ALLOWED_REPORT_TABS.has(activeTab)
      ? 'ENTREGABLES'
      : activeTab;

  useEffect(() => {
    setIsAnualDirty(false);
    setPendingTab(null);
  }, [activeCompanyId]);

  useEffect(() => {
    if (safeActiveTab !== 'ANUAL') {
      setIsAnualDirty(false);
      setPendingTab(null);
    }
  }, [safeActiveTab]);

  const handleTabChange = useCallback(
    (nextTab: ReportTabId) => {
      if (nextTab === safeActiveTab) return;
      if (safeActiveTab === 'ANUAL' && isAnualDirty) {
        setPendingTab(nextTab);
        return;
      }
      setPendingTab(null);
      setActiveTab(nextTab);
    },
    [safeActiveTab, isAnualDirty, setActiveTab]
  );

  const handleResultadosExportContextChange = useCallback(
    (ctx: {
      data?: FinancialStatementsResponse | null;
      prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null;
      segmentLabel?: string | null;
      viewMode?: '7COL' | '12COL';
      selectedSegmentId?: string;
    }) => {
      setResultadosViewMode(ctx.viewMode ?? '7COL');
      setResultadosExportContext(ctx);
    },
    [setResultadosExportContext]
  );

  const deliverableTabForActive: Parameters<typeof openDeliverables>[0] =
    safeActiveTab === 'BALANZA' || safeActiveTab === 'RESULTADOS' || safeActiveTab === 'BALANCE'
      ? safeActiveTab
      : 'DOSSIER';

  return {
    openLedger, openDeliverables, activeTab, isReadOnlyClient, setActiveTab, satXmlType,
    setSatXmlType, anexo24Options, setAnexo24Options, data, prevReports, isLoadingPrevReports,
    isLoading, isError, error, refetch, isPeriodLocked, satXmlData, isLoadingXml, isErrorXml,
    xmlError, refetchXml, cancelledCfdisWithPoliza, setBalanzaExportOptions,
    handleDownloadXml, handleExportBalanzaCsv, setIsAnualDirty, pendingTab, setPendingTab,
    resultadosViewMode, safeActiveTab, handleTabChange, handleResultadosExportContextChange,
    deliverableTabForActive
  };
}

function ReportesFullView() {
  const estado = useVistaReportes();
  return <EstadoDeReportes {...estado} />;
}
