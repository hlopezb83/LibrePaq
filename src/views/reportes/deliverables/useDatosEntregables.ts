import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../lib/api-client';
import { MESES_SAT } from '../../../shared/sat-constants';
import { calculateDia17Deadline, getLastDateForPeriod } from '../../../shared/date-utils';
import { computeIsrSaldoNoAplicado, formatDeliverableVerticalPct, resolveDeliverablePrevMonthTarget } from '../../../shared/engine/deliverables-summary.helper';
import { computeExtendedFinancialStatements } from '../../../shared/engine/extended-statements.engine';
import { computeExecutiveFinancialRatios } from '../../../shared/engine/financial-ratios.engine';
import { type useOpcionesEntregables } from './useOpcionesEntregables';

export function useDatosEntregables(opciones: ReturnType<typeof useOpcionesEntregables>) {
  const {
    company, year, period, isOpen, activeTab, selectedSegmentId, includeCoverRatios,
    includeResultados, includeNifAging, includeDia17
  } = opciones;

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
    data: currentReports, isLoading: isLoadingReports, isError: isErrorReports,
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

  const { data: priorMonth, isLoading: isLoadingPrevMonthReports,
    isError: failedPrevMonthReports, refetch: retryPrevMonthReports } = useQuery({
    queryKey: ['reports', company.id, prevMonthTarget.year, prevMonthTarget.period, ...(selectedSegmentId ? [selectedSegmentId] : [])],
    queryFn: () =>
      selectedSegmentId
        ? apiClient.getSegmentFinancialStatements(company.id, prevMonthTarget.year, prevMonthTarget.period, selectedSegmentId)
        : apiClient.getReports(company.id, prevMonthTarget.year, prevMonthTarget.period),
    enabled: isOpen && prevMonthTarget.year > 2000
  });

  const { data: prevReportsData, isLoading: isLoadingPrevReports,
    isError: failedPrevReports, refetch: retryPrevReports } = useQuery({
    queryKey: ['reports', company.id, year - 1, 13, ...(selectedSegmentId ? [selectedSegmentId] : [])],
    queryFn: () =>
      selectedSegmentId
        ? apiClient.getSegmentFinancialStatements(company.id, year - 1, 13, selectedSegmentId)
        : apiClient.getReports(company.id, year - 1, 13),
    enabled: isOpen && year > 2000
  });

  // Los tres cortes alimentan el dossier. Una simulación no puede convertirse en un comparativo oficial.
  const wrongBook = Boolean(currentReports?.simulation || priorMonth?.simulation || prevReportsData?.simulation);
  const reportsData = wrongBook ? undefined : currentReports;
  const prevMonthReportsData = wrongBook ? undefined : priorMonth;
  const asOfIso = useMemo(() => getLastDateForPeriod(year, period), [year, period]);

  const { data: agingData, isLoading: isLoadingAging,
    isError: failedAging, refetch: retryAging } = useQuery({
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

  const { data: bankReconciliations = [], isLoading: isLoadingBankRecons,
    isError: failedBankRecons, refetch: retryBankRecons } = useQuery({
    queryKey: ['deliverables-bank-recon', company.id, year, period, bankAccountIds.join(',')],
    queryFn: () =>
      Promise.all(
        bankAccountIds.map(async (id) => {
          const result = await apiClient.getBankReconciliation(company.id, id, year, period);
          if (result?.account?.id !== id || result.ejercicio !== year || result.periodo !== period) {
            throw new Error('La conciliación bancaria no corresponde a la cuenta y el periodo del expediente.');
          }
          return result;
        })
      ),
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
  const missingNif = includeNifAging && (failedAging || failedPrevReports || failedBankRecons);
  const missingComparison = (includeResultados || activeTab === 'RESULTADOS') && failedPrevMonthReports;
  const partial = Boolean(missingNif || missingComparison);
  const isErrorData = isErrorReports || partial || wrongBook;
  const dataError = wrongBook ? new Error('El expediente incluye una simulación. Actualiza los informes operativos antes de descargar.') : reportsError ?? (partial
    ? new Error('Faltan datos del periodo. Reintenta la consulta antes de exportar el expediente.')
    : null);
  const refetchData = () => {
    if (isErrorReports || currentReports?.simulation) void refetchReports();
    if (isErrorFiscal) void refetchFiscal();
    if (failedAging) void retryAging();
    if (failedPrevReports || prevReportsData?.simulation) void retryPrevReports();
    if (failedPrevMonthReports || priorMonth?.simulation) void retryPrevMonthReports();
    if (failedBankRecons) void retryBankRecons();
  };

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

  return {
    segments, selectedSegmentLabel, reportsData, isErrorReports, prevMonthReportsData, wrongBook,
    agingData, bankReconciliations, extendedStatements, fiscalData, isLoadingFiscal,
    isErrorFiscal, fiscalError, refetchFiscal, isLoadingData, isLoadingSecondary, isErrorData,
    dataError, refetchData, mesNombre, formatVerticalPct, isrSaldoNoAplicado,
    fechaVencimientoDia17, ratios
  };
}
