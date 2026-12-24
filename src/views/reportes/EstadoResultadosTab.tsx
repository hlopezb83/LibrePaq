import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { DEFAULT_DELIVERABLE_CONFIG, type DeliverableBrandingConfig } from '../../lib/deliverable-branding';
import { formatIncomePeriodLabel } from '../../shared/date-utils';
import type { Company, FinancialStatementsResponse } from '../../shared/types';
import { buildPrevAccMap } from './estadoResultadosHelpers';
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
  const { data: loadedBranding } = useQuery({
    queryKey: ['deliverable-branding', company.id, company.organizationId ?? null, ejercicio, effectivePeriod],
    queryFn: () => apiClient.loadDeliverableBranding(company.id, { organizationId: company.organizationId, year: ejercicio, period: effectivePeriod }),
    enabled: Boolean(company.id) && !branding
  });
  const sig = { ...DEFAULT_DELIVERABLE_CONFIG, ...(loadedBranding ?? {}), ...(branding ?? {}) };
  const [selectedSegmentId, setSelectedSegmentId] = useState('');
  const [viewMode, setViewMode] = useState<'7COL' | '12COL'>('7COL');
  useEffect(() => {
    setSelectedSegmentId('');
  }, [company.id]);
  const periodLabel = formatIncomePeriodLabel(ejercicio, effectivePeriod, mesNombre);
  const prevTarget = effectivePeriod === 1
    ? { year: ejercicio - 1, period: 12 }
    : { year: ejercicio, period: Math.min(effectivePeriod - 1, 12) };

  const { data: segments = [] } = useQuery({
    queryKey: ['business-segments', company.id],
    queryFn: () => apiClient.listBusinessSegments(company.id),
    enabled: Boolean(company.id)
  });

  const {
    data: currentSegment,
    isLoading: isLoadingSegment,
    isError: isSegmentError,
    error: segmentError
  } = useQuery({
    queryKey: ['reports', company.id, ejercicio, effectivePeriod, selectedSegmentId],
    queryFn: () => apiClient.getSegmentFinancialStatements(company.id, ejercicio, effectivePeriod, selectedSegmentId),
    enabled: Boolean(company.id && selectedSegmentId)
  });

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
  const p = er.periodTotals;
  const pm = prevEr?.periodTotals;
  const mesSales = p?.totalIngresos ?? 0;

  const utilidadOperativa = er.utilidadOperativa ?? er.utilidadBruta - er.totalGastos;
  const pUtilidadOperativa = p?.utilidadOperativa ?? (p ? p.utilidadBruta - p.totalGastos : 0);
  const pmUtilOp = pm?.utilidadOperativa ?? (pm ? pm.utilidadBruta - pm.totalGastos : 0);
  const rifProductos = er.rifProductos ?? [];
  const rifGastos = er.rifGastos ?? [];
  const rifNeto = er.rifNeto ?? 0;
  const pRifNeto = p?.rifNeto ?? 0;
  const pmRifNeto = pm?.rifNeto ?? 0;
  const uai = er.utilidadAntesImpuestos ?? utilidadOperativa + rifNeto;
  const pUai = p?.utilidadAntesImpuestos ?? pUtilidadOperativa + pRifNeto;
  const pmUai = pm?.utilidadAntesImpuestos ?? pmUtilOp + pmRifNeto;
  const totalIsr = er.totalIsr ?? 0;
  const pIsr = p?.totalIsr ?? 0;
  const pmIsr = pm?.totalIsr ?? 0;
  const isLoss = er.utilidadNeta < 0;

  const prevAccMap = buildPrevAccMap(prevEr);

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
    isSegmentError, segmentError, comparisonBlocked, isLoadingPrevMonth, isWaitingSegment, er, prevEr, p, pm,
    mesSales, utilidadOperativa, pUtilidadOperativa, pmUtilOp, rifProductos, rifGastos,
    rifNeto, pRifNeto, pmRifNeto, uai, pUai, pmUai, totalIsr, pIsr, pmIsr, isLoss, prevAccMap,
    activeSeg, activeSegmentLabel
  };
}

export function EstadoResultadosTab(props: EstadoResultadosTabProps) {
  const estado = useResultadosComparativos(props);
  if (estado.comparisonBlocked) return <p role="alert">El comparativo requiere datos operativos. Actualiza los informes.</p>;
  return <ContenidoResultadosComparativos {...estado} />;
}
