import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useCompany } from '../../../context/CompanyContext';
import { useToast } from '../../../context/ToastContext';
import { apiClient } from '../../../lib/api-client';
import { MESES_SAT } from '../../../shared/sat-constants';
import { calculateDia17Deadline, getLastDateForPeriod } from '../../../shared/date-utils';
import {
  computeIsrSaldoNoAplicado,
  formatDeliverableVerticalPct,
  resolveDeliverablePrevMonthTarget
} from '../../../shared/engine/deliverables-summary.helper';
import { computeExtendedFinancialStatements } from '../../../shared/engine/extended-statements.engine';
import { computeExecutiveFinancialRatios } from '../../../shared/engine/financial-ratios.engine';
import type { DeliverableBrandingConfig } from '../../../lib/deliverable-branding';
import type { Company } from '../../../shared/types';
import { useCopyToClipboard } from '../../../hooks/useCopyToClipboard';
import { exportDeliverablesXlsx } from '../../../lib/excel-export';
import { downloadDossierClosingZip } from './deliverableDossierExport';
import { toFriendlyErrorMessage } from '../../../lib/friendly-error';
import { exportAllDeliverablesCsv } from './deliverableCsvExport';
import { generateDeliverableSummaryText } from './deliverableSummaryText';
import {
  DEFAULT_DELIVERABLE_CONFIG,
  hasAnyDefaultSignature,
  useDeliverableBranding
} from './useDeliverableBranding';

export type DeliverableTabId = 'DOSSIER' | 'BALANZA' | 'RESULTADOS' | 'BALANCE' | 'DIA17' | 'CONFIG';
export { DEFAULT_DELIVERABLE_CONFIG, hasAnyDefaultSignature };

interface UseExecutiveDeliverablesParams {
  company: Company;
  year: number;
  period: number;
  isOpen: boolean;
  onClose: () => void;
  initialTab?: DeliverableTabId;
}

export function useExecutiveDeliverables({
  company, year, period, isOpen, initialTab = 'DOSSIER'
}: UseExecutiveDeliverablesParams) {
  const toast = useToast();
  const { isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnly = isReadOnlyClient || isReadOnlySupportMode;
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [activeTab, setActiveTabState] = useState<DeliverableTabId>(initialTab);
  const [isExporting, setIsExporting] = useState(false);
  const [selectedSegmentId, setSelectedSegmentId] = useState('');
  const branding = useDeliverableBranding(company, isReadOnly, year, period);

  useEffect(() => {
    setSelectedSegmentId('');
  }, [company.id]);

  const [includeCoverRatios, setIncludeCoverRatios] = useState(true);
  const [includeBalanza, setIncludeBalanza] = useState(true);
  const [includeResultados, setIncludeResultados] = useState(true);
  const [includeBalance, setIncludeBalance] = useState(true);
  const [includeNifAging, setIncludeNifAging] = useState(true);
  const [includeDia17, setIncludeDia17] = useState(true);
  const [hideZeroAccounts, setHideZeroAccounts] = useState(false);

  const selectedDocsCount = [
    includeCoverRatios, includeBalanza, includeResultados, includeBalance, includeNifAging, includeDia17
  ].filter(Boolean).length;
  const { copiedKey, copy: copySummaryToClipboard } = useCopyToClipboard<'summary'>(3000);
  const copiedSummary = copiedKey === 'summary';

  useEffect(() => {
    if (isOpen && initialTab) setActiveTabState(initialTab);
  }, [isOpen, initialTab]);

  const setActiveTab = (next: DeliverableTabId) => setActiveTabState(next);

  const { data: segments = [] } = useQuery({
    queryKey: ['business-segments', company.id],
    queryFn: () => apiClient.listBusinessSegments(company.id),
    enabled: isOpen && Boolean(company.id)
  });

  const selectedSegment = useMemo(
    () => segments.find((s) => s.id === selectedSegmentId) ?? null,
    [segments, selectedSegmentId]
  );
  const selectedSegmentLabel = selectedSegment ? `${selectedSegment.code} — ${selectedSegment.name}` : null;

  const {
    data: reportsData, isLoading: isLoadingReports, isError: isErrorReports,
    error: reportsError, refetch: refetchReports
  } = useQuery({
    queryKey: ['reports', company.id, year, period, ...(selectedSegmentId ? [selectedSegmentId] : [])],
    queryFn: () =>
      selectedSegmentId
        ? apiClient.getSegmentFinancialStatements(company.id, year, period, selectedSegmentId)
        : apiClient.getReports(company.id, year, period),
    enabled: isOpen
  });

  const prevMonthTarget = useMemo(
    () => resolveDeliverablePrevMonthTarget(year, period),
    [year, period]
  );

  const { data: prevMonthReportsData, isLoading: isLoadingPrevMonthReports } = useQuery({
    queryKey: ['reports', company.id, prevMonthTarget.year, prevMonthTarget.period, ...(selectedSegmentId ? [selectedSegmentId] : [])],
    queryFn: () =>
      selectedSegmentId
        ? apiClient.getSegmentFinancialStatements(company.id, prevMonthTarget.year, prevMonthTarget.period, selectedSegmentId)
        : apiClient.getReports(company.id, prevMonthTarget.year, prevMonthTarget.period),
    enabled: isOpen && prevMonthTarget.year > 2000
  });

  const { data: prevReportsData, isLoading: isLoadingPrevReports } = useQuery({
    queryKey: ['reports', company.id, year - 1, 13, ...(selectedSegmentId ? [selectedSegmentId] : [])],
    queryFn: () =>
      selectedSegmentId
        ? apiClient.getSegmentFinancialStatements(company.id, year - 1, 13, selectedSegmentId)
        : apiClient.getReports(company.id, year - 1, 13),
    enabled: isOpen && year > 2000
  });

  const asOfIso = useMemo(() => getLastDateForPeriod(year, period), [year, period]);

  const { data: agingData, isLoading: isLoadingAging } = useQuery({
    queryKey: ['cxc-cxp', company.id, asOfIso],
    queryFn: () => apiClient.getCxcCxpAging(company.id, asOfIso),
    enabled: isOpen
  });

  const bankAccountIds = useMemo(
    () =>
      (reportsData?.trialBalance ?? [])
        .filter((a) => a.isAffectable && (a.code.startsWith('102') || a.satGroupCode?.startsWith('102')))
        .map((a) => a.id),
    [reportsData]
  );

  const { data: bankReconciliations = [], isLoading: isLoadingBankRecons } = useQuery({
    queryKey: ['deliverables-bank-recon', company.id, year, period, bankAccountIds.join(',')],
    queryFn: () =>
      Promise.all(
        bankAccountIds.map((id) =>
          apiClient.getBankReconciliation(company.id, id, year, period).catch(() => null)
        )
      ).then((rows) => rows.filter((r): r is NonNullable<typeof r> => r !== null)),
    enabled: isOpen && bankAccountIds.length > 0
  });

  const extendedStatements = useMemo(() => {
    if (!reportsData) return null;
    return computeExtendedFinancialStatements({
      company, ejercicio: year, periodo: period,
      currentTrialBalance: reportsData.trialBalance,
      previousTrialBalance: prevReportsData?.trialBalance ?? null,
      currentClosingMovements: reportsData.closingMovementsByAccountId ?? null,
      previousClosingMovements: prevReportsData?.closingMovementsByAccountId ?? null
    });
  }, [company, year, period, reportsData, prevReportsData]);

  const {
    data: fiscalData, isLoading: isLoadingFiscal, isError: isErrorFiscal,
    error: fiscalError, refetch: refetchFiscal
  } = useQuery({
    queryKey: ['fiscal-workpaper', company.id, year, Math.min(period, 12)],
    queryFn: () => apiClient.getFiscalWorkpaper(company.id, year, Math.min(period, 12)),
    enabled: isOpen
  });

  const isLoadingData = isLoadingReports;
  const isLoadingSecondary = Boolean(
    ((includeResultados || activeTab === 'RESULTADOS') && isLoadingPrevMonthReports) ||
    (includeNifAging && (isLoadingPrevReports || isLoadingAging || (bankAccountIds.length > 0 && isLoadingBankRecons))) ||
    ((includeDia17 || includeCoverRatios || activeTab === 'DIA17') && isLoadingFiscal)
  );
  const isErrorData = isErrorReports;
  const dataError = reportsError;
  const refetchData = () => { void refetchReports(); void refetchFiscal(); };

  const mesNombre = useMemo(
    () => MESES_SAT.find((m) => m.periodo === period)?.nombre || `Periodo ${period}`,
    [period]
  );

  const formatVerticalPct = formatDeliverableVerticalPct;

  const isrSaldoNoAplicado = useMemo(
    () => computeIsrSaldoNoAplicado(fiscalData, company.rfc),
    [company.rfc, fiscalData]
  );

  const fechaVencimientoDia17 = useMemo(
    () => calculateDia17Deadline(year, period).formattedSpanish,
    [year, period]
  );

  const ratios = useMemo(
    () => (reportsData ? computeExecutiveFinancialRatios(reportsData) : null),
    [reportsData]
  );

  const brandingConfig: DeliverableBrandingConfig = {
    firmName: branding.firmName,
    preparerName: branding.preparerName,
    auditorName: branding.auditorName,
    auditorCedula: branding.auditorCedula,
    legalRepName: branding.legalRepName,
    legalRepTitle: branding.legalRepTitle,
    issuanceCity: branding.issuanceCity,
    logoDataUrl: branding.logoDataUrl,
    accountantNotes: branding.accountantNotes
  };

  const fiscalUnavailable = isErrorFiscal || !fiscalData;
  const exportBlocked = !reportsData || isErrorReports || isLoadingSecondary ||
    ((includeDia17 || includeCoverRatios) && fiscalUnavailable);
  const handleClosingZip = () => {
    if (!reportsData || selectedSegmentId || isErrorReports || (includeDia17 && fiscalUnavailable)) return;
    try {
      downloadDossierClosingZip({ company, year, period, reportsData, fiscalData, includeDia17 });
    } catch (err) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo generar la carpeta de cierre.'));
    }
  };
  const handlePrint = () => window.print();

  const handleExportAllCsv = () => {
    if (!reportsData || exportBlocked) return;
    const exported = exportAllDeliverablesCsv({
      reportsData,
      prevMonthIncomeStatement: prevMonthReportsData?.incomeStatement,
      fiscalData,
      extendedStatements,
      agingData,
      bankReconciliations,
      company,
      year,
      period,
      formatVerticalPct,
      hideZeroAccounts,
      includeCoverRatios,
      includeBalanza,
      includeResultados,
      includeBalance,
      includeDia17,
      includeNifAging,
      branding: brandingConfig,
      ratios,
      selectedSegmentLabel
    });
    if (exported) toast.success('¡Paquete .ZIP (CSV) de cédulas descargado exitosamente!');
    else toast.warning('No hay cédulas con datos seleccionadas para exportar.');
  };

  const handleExportAllXlsx = async () => {
    if (!reportsData || isExporting || exportBlocked) return;
    try {
      setIsExporting(true);
      const exported = await exportDeliverablesXlsx({
        reportsData,
        prevMonthIncomeStatement: prevMonthReportsData?.incomeStatement,
        fiscalData,
        company,
        year,
        period,
        formatVerticalPct,
        extendedStatements,
        bankReconciliations,
        agingData,
        mesNombre,
        hideZeroAccounts,
        includeCoverRatios,
        includeBalanza,
        includeResultados,
        includeBalance,
        includeDia17,
        includeNifAging,
        branding: brandingConfig,
        ratios,
        selectedSegmentLabel
      });
      if (exported) toast.success('¡Dossier Ejecutivo descargado exitosamente en Excel (.XLSX)!');
      else toast.warning('No hay cédulas con datos seleccionadas para descargar.');
    } catch (err) {
      console.warn('[Deliverables] Falló exportación XLSX, usando respaldo CSV:', err);
      toast.warning('No se pudo generar el Excel (.XLSX); se descargó el Paquete .ZIP (CSV).');
      handleExportAllCsv();
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopyExecutiveSummary = async () => {
    if (!reportsData) return;
    if (fiscalUnavailable) {
      toast.warning('Reintenta la carga de Día 17 antes de copiar el resumen fiscal.');
      return;
    }
    const summary = generateDeliverableSummaryText({
      company, year, mesNombre,
      issuanceCity: branding.issuanceCity,
      issuanceDate: branding.issuanceDate,
      firmName: branding.firmName,
      auditorName: branding.auditorName,
      auditorCedula: branding.auditorCedula,
      legalRepName: branding.legalRepName,
      legalRepTitle: branding.legalRepTitle,
      reportsData, fiscalData, formatVerticalPct,
      accountantNotes: branding.accountantNotes,
      prevMonthEr: prevMonthReportsData?.incomeStatement,
      agingData,
      extendedStatements,
      selectedSegmentLabel
    });
    const copied = await copySummaryToClipboard(summary, 'summary');
    if (copied) toast.success('¡Resumen Ejecutivo formal copiado al portapapeles!');
    else toast.error('No se pudo copiar el resumen al portapapeles.');
  };

  return {
    dialogRef, activeTab, setActiveTab, isExporting, isReadOnly,
    segments, selectedSegmentId, setSelectedSegmentId, selectedSegmentLabel,
    ...branding,
    includeCoverRatios, setIncludeCoverRatios, includeBalanza, setIncludeBalanza,
    includeResultados, setIncludeResultados, includeBalance, setIncludeBalance,
    includeNifAging, setIncludeNifAging, includeDia17, setIncludeDia17,
    hideZeroAccounts, setHideZeroAccounts, selectedDocsCount, copiedSummary,
    reportsData, prevMonthReportsData, fiscalData, extendedStatements, agingData, bankReconciliations,
    isLoadingData, isLoadingSecondary, isErrorData, dataError, refetchData,
    isLoadingFiscal, isErrorFiscal, fiscalError, refetchFiscal,
    mesNombre, formatVerticalPct,
    isrSaldoNoAplicado, fechaVencimientoDia17,
    handleClosingZip, exportBlocked, fiscalUnavailable, handlePrint, handleExportAllCsv, handleExportAllXlsx, handleCopyExecutiveSummary
  };
}
