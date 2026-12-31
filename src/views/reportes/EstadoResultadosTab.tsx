import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import type { DeliverableBrandingConfig } from '../../lib/deliverable-branding';
import { resolveDeliverablePrevMonthTarget } from '../../shared/engine/deliverables-summary.helper';
import { formatIncomePeriodLabel } from '../../shared/date-utils';
import type { Company, FinancialStatementsResponse } from '../../shared/types';
import { useReportSegment } from './useReportSegment';
import { useReportBranding } from './useReportBranding';
import { incomeComparison } from './estadoResultadosHelpers';
import { ContenidoResultadosComparativos } from './ContenidoResultadosComparativos';

interface EstadoResultadosTabProps {
  company: Company;
  ejercicio: number;
  periodo?: number;
  mesNombre: string;
  incomeStatement: FinancialStatementsResponse['incomeStatement'];
  onSelectAccount: (accountId: string) => void;
  branding?: Partial<DeliverableBrandingConfig> | null;
  onExportContextChange?: (ctx: {
    data: FinancialStatementsResponse | null;
    prevMonthIncomeStatement: FinancialStatementsResponse['incomeStatement'] | null;
    segmentLabel: string | null;
    comparisonBlocked?: boolean;
    viewMode?: '7COL' | '12COL';
    selectedSegmentId?: string;
  }) => void;
}

export function useResultadosComparativos({
  company, ejercicio, periodo, mesNombre, incomeStatement, onSelectAccount, branding, onExportContextChange
}: EstadoResultadosTabProps) {
  const toast = useToast();
  const effectivePeriod = periodo ?? company.currentPeriod ?? 10;
  const sig = useReportBranding(company, ejercicio, effectivePeriod, branding);
  const [selectedSegmentId, setSelectedSegmentId] = useState('');
  const [viewMode, setViewMode] = useState<'7COL' | '12COL'>('7COL');
  useEffect(() => {
    setSelectedSegmentId('');
  }, [company.id]);
  const periodLabel = formatIncomePeriodLabel(ejercicio, effectivePeriod, mesNombre);
  const prevTarget = resolveDeliverablePrevMonthTarget(ejercicio, effectivePeriod);

  const { segments, segmentReports: currentSegment, isLoadingSegment, isSegmentError, segmentError } =
    useReportSegment(company, ejercicio, effectivePeriod, selectedSegmentId);

  const { data: prevMonthReports, isLoading: isLoadingPrevMonth } = useQuery({
    queryKey: ['reports', company.id, prevTarget.year, prevTarget.period, selectedSegmentId],
    queryFn: () =>
      selectedSegmentId
        ? apiClient.getSegmentFinancialStatements(company.id, prevTarget.year, prevTarget.period, selectedSegmentId)
        : apiClient.getReports(company.id, prevTarget.year, prevTarget.period),
    enabled: Boolean(company.id && prevTarget.year > 2000)
  });

  const comparisonBlocked = Boolean((selectedSegmentId && currentSegment?.simulation) || prevMonthReports?.simulation);
  const segmentReports = comparisonBlocked ? undefined : currentSegment;
  const isWaitingSegment = Boolean(selectedSegmentId && (isLoadingSegment || !segmentReports));
  const er = selectedSegmentId ? (segmentReports?.incomeStatement ?? incomeStatement) : incomeStatement;
  const prevEr = !isLoadingPrevMonth && !comparisonBlocked ? (prevMonthReports?.incomeStatement ?? null) : null;
  const activeSeg = segments.find((s) => s.id === selectedSegmentId);
  const activeSegmentLabel = activeSeg ? `${activeSeg.code} — ${activeSeg.name}` : null;

  useEffect(() => {
    onExportContextChange?.({
      data: selectedSegmentId ? (segmentReports ?? null) : null,
      prevMonthIncomeStatement: prevEr,
      segmentLabel: activeSegmentLabel,
      comparisonBlocked,
      viewMode,
      selectedSegmentId
    });
  }, [onExportContextChange, selectedSegmentId, segmentReports, prevEr, activeSegmentLabel, viewMode, comparisonBlocked]);

  return {
    company, ejercicio, onSelectAccount, toast, effectivePeriod, sig, selectedSegmentId,
    setSelectedSegmentId, viewMode, setViewMode, periodLabel, segments, segmentReports,
    isSegmentError, segmentError, comparisonBlocked, isLoadingPrevMonth, isWaitingSegment, er, prevEr,
    ...incomeComparison(er, prevEr),
    activeSeg, activeSegmentLabel
  };
}

export function EstadoResultadosTab(props: EstadoResultadosTabProps) {
  const estado = useResultadosComparativos(props);
  if (estado.comparisonBlocked) return <p role="alert">El comparativo requiere datos operativos. Actualiza los informes.</p>;
  return <ContenidoResultadosComparativos {...estado} />;
}
