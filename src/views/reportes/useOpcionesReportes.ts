import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { readSearchParam } from '../../routerSearchSchemas';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { type BalanzaExportFilterOptions } from './reportesCsvExport';
import type { FinancialStatementsResponse } from '../../shared/types';
import { getTodayLocalIso } from '../../shared/date-utils';
import { type SatXmlType } from '../../shared/sat-anexo24';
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

export function useOpcionesReportes() {
  const { activeCompany, activeCompanyId, isReadOnlyClient: rawReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnlyClient = Boolean(rawReadOnlyClient || isReadOnlySupportMode);
  const toast = useToast();
  const navigate = useNavigate();
  const currentYear = activeCompany?.currentYear;
  const currentPeriod = activeCompany?.currentPeriod;

  const urlTab = useRouterState({
    select: (s) => readSearchParam(s.location.search, 'tab')
  });
  const urlDossier = useRouterState({
    select: (s) => readSearchParam(s.location.search, 'dossier')
  });
  const isDossierRequested = urlDossier === 'true';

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
    comparisonBlocked?: boolean;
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
        search: (prev) => ({ ...prev, tab: safeTab, dossier: undefined }),
        replace: true
      });
    },
    [navigate, isReadOnlyClient]
  );

  const consumeDossierParam = useCallback(() => {
    void navigate({
      to: '/reportes',
      search: (prev) => ({ ...prev, tab: 'ENTREGABLES', dossier: undefined }),
      replace: true
    });
  }, [navigate]);

  return {
    activeCompanyId, isReadOnlyClient, toast, currentYear, currentPeriod, isDossierRequested,
    activeTab, satXmlType, setSatXmlType, anexo24Options, setAnexo24Options,
    balanzaExportOptions, setBalanzaExportOptions, resultadosExportContext,
    setResultadosExportContext, setActiveTab, consumeDossierParam
  };
}
