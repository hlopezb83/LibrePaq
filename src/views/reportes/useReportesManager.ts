import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { annualTaxClient } from '../../lib/annual-tax-client';
import { apiClient } from '../../lib/api-client';
import { downloadBlobFile } from '../../lib/formatters';
import { exportActiveReportCsv, type BalanzaExportFilterOptions } from './reportesCsvExport';
import type { FinancialStatementsResponse } from '../../shared/types';
import { getTodayLocalIso } from '../../shared/date-utils';
import { computeMonthlyIncomeStatement12Col } from '../../shared/engine/income-statement-12m.engine';
import { detectCancelledCfdisWithLivePoliza } from '../../shared/engine/three-way-tieout.helpers';
import {
  isValidSatNumOrden,
  isValidSatNumTramite,
  type SatXmlType
} from '../../shared/sat-anexo24';
import type { Anexo24UiOptions } from './Anexo24OptionsBar';
import { PARTNER_ALLOWED_REPORT_TABS, type ReportTabId } from './ReportesHeaderBar';

const VALID_REPORT_TABS: readonly ReportTabId[] = [
  'BALANZA',
  'RESULTADOS',
  'BALANCE',
  'AUXILIARES',
  'FLUJOS_CAPITAL',
  'ANUAL',
  'ANEXO24',
  'ENTREGABLES'
];

function resolveReportTab(raw: unknown): ReportTabId | null {
  if (typeof raw !== 'string') return null;
  const param = raw.toUpperCase();
  if (param === 'DOSSIER') return 'ENTREGABLES';
  return VALID_REPORT_TABS.includes(param as ReportTabId) ? (param as ReportTabId) : null;
}

export function useReportesManager() {
  const { activeCompany, activeCompanyId, isReadOnlyClient: rawReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnlyClient = Boolean(rawReadOnlyClient || isReadOnlySupportMode);
  const toast = useToast();
  const navigate = useNavigate();
  const currentYear = activeCompany?.currentYear;
  const currentPeriod = activeCompany?.currentPeriod;

  const urlTab: unknown = useRouterState({
    select: (s) => (s.location.search as Record<string, unknown>)?.tab
  });
  const urlDossier: unknown = useRouterState({
    select: (s) => (s.location.search as Record<string, unknown>)?.dossier
  });
  const isDossierRequested = urlDossier === true || urlDossier === 'true';

  const [activeTab, setActiveTabState] = useState<ReportTabId>(() => {
    if (isDossierRequested) return 'ENTREGABLES';
    const resolved = resolveReportTab(urlTab);
    if (isReadOnlyClient) {
      return resolved && PARTNER_ALLOWED_REPORT_TABS.has(resolved) ? resolved : 'ENTREGABLES';
    }
    return resolved ?? 'BALANZA';
  });
  const [satXmlType, setSatXmlType] = useState<SatXmlType>('balanza');
  const [anexo24Options, setAnexo24Options] = useState<Anexo24UiOptions>({
    tipoEnvio: 'N',
    fechaModBal: getTodayLocalIso(),
    tipoSolicitud: 'AF',
    numOrden: '',
    numTramite: ''
  });
  const [balanzaExportOptions, setBalanzaExportOptions] = useState<BalanzaExportFilterOptions>({
    levelScope: 'ALL',
    omitZeroAccounts: false
  });
  const [resultadosExportContext, setResultadosExportContext] = useState<{
    data?: FinancialStatementsResponse | null;
    prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null;
    segmentLabel?: string | null;
    viewMode?: '7COL' | '12COL';
    selectedSegmentId?: string;
  }>({});

  useEffect(() => {
    setAnexo24Options({
      tipoEnvio: 'N',
      fechaModBal: getTodayLocalIso(),
      tipoSolicitud: 'AF',
      numOrden: '',
      numTramite: ''
    });
    setResultadosExportContext({});
  }, [activeCompanyId]);

  useEffect(() => {
    if (isDossierRequested) {
      setActiveTabState('ENTREGABLES');
      return;
    }
    const next = resolveReportTab(urlTab);
    if (isReadOnlyClient) {
      if (next && PARTNER_ALLOWED_REPORT_TABS.has(next)) {
        setActiveTabState(next);
      } else {
        setActiveTabState((prev) =>
          PARTNER_ALLOWED_REPORT_TABS.has(prev) ? prev : 'ENTREGABLES'
        );
      }
      return;
    }
    if (next) setActiveTabState(next);
  }, [urlTab, isDossierRequested, isReadOnlyClient]);

  const setActiveTab = useCallback(
    (nextTab: ReportTabId) => {
      const safeTab =
        isReadOnlyClient && !PARTNER_ALLOWED_REPORT_TABS.has(nextTab)
          ? 'ENTREGABLES'
          : nextTab;
      setActiveTabState(safeTab);
      void navigate({
        to: '/reportes',
        search: ((prev: Record<string, unknown>) => ({ ...prev, tab: safeTab, dossier: undefined })) as unknown as Record<string, string>,
        replace: true
      });
    },
    [navigate, isReadOnlyClient]
  );

  const consumeDossierParam = useCallback(() => {
    void navigate({
      to: '/reportes',
      search: ((prev: Record<string, unknown>) => {
        const next: Record<string, unknown> = { ...prev, tab: 'ENTREGABLES' };
        delete next.dossier;
        return next;
      }) as unknown as Record<string, string>,
      replace: true
    });
  }, [navigate]);

  const { data: periodLock } = useQuery({
    queryKey: ['period-lock', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear ?? 2026, currentPeriod ?? 10),
    enabled: Boolean(activeCompanyId && currentYear && currentPeriod)
  });
  const isPeriodLocked = Boolean(periodLock?.isLocked);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['reports', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getReports(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });

  const { data: prevReports, isLoading: isLoadingPrevReports } = useQuery({
    queryKey: ['reports', activeCompanyId, currentYear ? currentYear - 1 : undefined, 13],
    queryFn: () => apiClient.getReports(activeCompanyId, (currentYear ?? 2026) - 1, 13),
    enabled: Boolean(
      activeCompanyId && activeTab === 'FLUJOS_CAPITAL' && currentYear && currentYear > 2000
    )
  });

  const { data: annualTaxData } = useQuery({
    queryKey: ['annual-tax', activeCompanyId, currentYear ?? 2026],
    queryFn: () => annualTaxClient.getAnnualTaxSummary(activeCompanyId, currentYear ?? 2026),
    enabled: Boolean(activeCompanyId && activeTab === 'ANUAL' && !isReadOnlyClient)
  });

  const { data: balanzaCfdis = [] } = useQuery({
    queryKey: ['cfdis', activeCompanyId],
    queryFn: () => apiClient.getCfdis(activeCompanyId),
    enabled: Boolean(activeCompanyId && activeTab === 'BALANZA' && !isReadOnlyClient)
  });

  const { data: balanzaPolizas = [] } = useQuery({
    queryKey: ['polizas', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPolizas(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId && activeTab === 'BALANZA' && !isReadOnlyClient)
  });

  const isEr12Col = activeTab === 'RESULTADOS' && resultadosExportContext.viewMode === '12COL';
  const er12Year = data?.ejercicio ?? currentYear ?? 2026;
  const { data: er12Accounts } = useQuery({
    queryKey: ['accounts', activeCompanyId, er12Year, 12],
    queryFn: () => apiClient.getAccounts(activeCompanyId, er12Year, 12),
    enabled: Boolean(activeCompanyId && isEr12Col)
  });
  const { data: er12Polizas } = useQuery({
    queryKey: ['polizas', activeCompanyId, er12Year, 'ALL'],
    queryFn: () => apiClient.getPolizas(activeCompanyId, er12Year, 'ALL'),
    enabled: Boolean(activeCompanyId && isEr12Col)
  });

  const cancelledCfdisWithPoliza = useMemo(
    () =>
      detectCancelledCfdisWithLivePoliza(
        balanzaCfdis,
        balanzaPolizas,
        data?.ejercicio ?? currentYear,
        data?.periodo ?? currentPeriod
      ),
    [balanzaCfdis, balanzaPolizas, data?.ejercicio, data?.periodo, currentYear, currentPeriod]
  );

  const validOrdenQuery =
    !anexo24Options.numOrden.trim() || isValidSatNumOrden(anexo24Options.numOrden)
      ? anexo24Options.numOrden.trim().toUpperCase() || undefined
      : undefined;
  const validTramiteQuery =
    !anexo24Options.numTramite.trim() || isValidSatNumTramite(anexo24Options.numTramite)
      ? anexo24Options.numTramite.trim().toUpperCase() || undefined
      : undefined;

  const {
    data: satXmlData,
    isLoading: isLoadingXml,
    isError: isErrorXml,
    error: xmlError,
    refetch: refetchXml
  } = useQuery({
    queryKey: [
      'sat-xml',
      activeCompanyId,
      satXmlType,
      currentYear,
      currentPeriod,
      anexo24Options.tipoEnvio,
      anexo24Options.fechaModBal,
      anexo24Options.balanzaLevel,
      anexo24Options.omitZeroAccounts,
      anexo24Options.tipoSolicitud,
      validOrdenQuery,
      validTramiteQuery
    ],
    queryFn: () =>
      apiClient.getSatXml(activeCompanyId, satXmlType, currentYear, currentPeriod, {
        tipoEnvio: anexo24Options.tipoEnvio,
        fechaModBal: anexo24Options.fechaModBal,
        balanzaLevel: anexo24Options.balanzaLevel,
        omitZeroAccounts: anexo24Options.omitZeroAccounts,
        tipoSolicitud: anexo24Options.tipoSolicitud,
        numOrden: validOrdenQuery,
        numTramite: validTramiteQuery
      }),
    enabled: Boolean(activeCompanyId && activeTab === 'ANEXO24' && !isReadOnlyClient)
  });

  const handleDownloadXml = () => {
    if (!satXmlData) return;
    downloadBlobFile(satXmlData.filename, satXmlData.xml, 'application/xml;charset=utf-8');
    toast.success(`XML Anexo 24 descargado: ${satXmlData.filename}`);
  };

  const handleExportBalanzaCsv = () => {
    if (!data) return;
    if (isReadOnlyClient && activeTab !== 'RESULTADOS' && activeTab !== 'BALANCE') return;
    if (activeTab === 'ANUAL' && !annualTaxData) {
      toast.info('Calculando resumen de Declaración Anual, intenta nuevamente en un segundo.');
      return;
    }
    if (isEr12Col) {
      if (!er12Accounts || !er12Polizas) {
        toast.info('Calculando Estado de Resultados 12 Columnas, intenta nuevamente en un segundo.');
        return;
      }
      const incomeStatement12Col = computeMonthlyIncomeStatement12Col(
        data.company,
        er12Accounts,
        er12Polizas,
        data.ejercicio,
        { businessSegmentId: resultadosExportContext.selectedSegmentId || null }
      );
      const msg = exportActiveReportCsv({
        activeTab,
        data,
        segmentLabel: resultadosExportContext.segmentLabel ?? null,
        incomeStatement12Col
      });
      toast.success(msg);
      return;
    }
    if (activeTab === 'RESULTADOS' && resultadosExportContext.selectedSegmentId && !resultadosExportContext.data) {
      toast.info('Cargando Estado de Resultados del segmento seleccionado, intenta nuevamente en un segundo.');
      return;
    }
    const effectiveData =
      activeTab === 'RESULTADOS' && resultadosExportContext.data
        ? resultadosExportContext.data
        : data;
    const prevMonthIncomeStatement =
      activeTab === 'RESULTADOS'
        ? (resultadosExportContext.prevMonthIncomeStatement ?? null)
        : undefined;
    const segmentLabel =
      activeTab === 'RESULTADOS' ? (resultadosExportContext.segmentLabel ?? null) : undefined;
    const msg = exportActiveReportCsv({
      activeTab,
      data: effectiveData,
      annualTaxData,
      balanzaOptions: balanzaExportOptions,
      prevMonthIncomeStatement,
      segmentLabel
    });
    toast.success(msg);
  };

  return {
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
  };
}
