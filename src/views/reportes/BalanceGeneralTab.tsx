import { useEffect, useState } from 'react';
import { formatCurrency } from '../../lib/formatters';
import type { DeliverableBrandingConfig } from '../../lib/deliverable-branding';
import { formatBalanceCutoffLabel } from '../../shared/date-utils';
import type { AccountWithBalance, Company, FinancialStatementsResponse } from '../../shared/types';
import { c160 } from '../../components/ui/cls';
import { useReportSegment } from './useReportSegment';
import { fmtPct, signedYtd } from './estadoResultadosHelpers';
import { useReportBranding } from './useReportBranding';
import { ContenidoBalanceGeneral } from './ContenidoBalanceGeneral';

interface BalanceGeneralTabProps {
  company: Company;
  ejercicio: number;
  periodo?: number;
  mesNombre: string;
  balanceSheet: FinancialStatementsResponse['balanceSheet'];
  onSelectAccount: (accountId: string) => void;
  onViewIncomeStatement?: () => void;
  branding?: Partial<DeliverableBrandingConfig> | null;
}

export function useBalanceGeneral({
  company, ejercicio, periodo, mesNombre, balanceSheet, onSelectAccount, onViewIncomeStatement, branding
}: BalanceGeneralTabProps) {
  const [selectedSegmentId, setSelectedSegmentId] = useState('');
  useEffect(() => {
    setSelectedSegmentId('');
  }, [company.id]);

  const effectivePeriod = periodo ?? company.currentPeriod ?? 10;

  const sig = useReportBranding(company, ejercicio, effectivePeriod, branding);
  const { segments, segmentReports, isLoadingSegment, isSegmentError, segmentError } =
    useReportSegment(company, ejercicio, effectivePeriod, selectedSegmentId);

  const bs = selectedSegmentId && segmentReports ? segmentReports.balanceSheet : balanceSheet;
  const activeSeg = segments.find((s) => s.id === selectedSegmentId);
  const cutoffLabel = formatBalanceCutoffLabel(ejercicio, effectivePeriod, mesNombre);
  const isLoss = bs.utilidadEjercicio < 0;
  const totalCapital = bs.totalPasivoMasCapital - bs.totalPasivo;
  const isBalanced = bs.isBalanced ?? Math.abs(bs.totalActivo - bs.totalPasivoMasCapital) < 0.05;

  const nif = bs.nifB6;
  const actCirc = nif?.activoCirculante ?? bs.activos;
  const actNoCirc = nif?.activoNoCirculante ?? [];
  const pasCp = nif?.pasivoCortoPlazo ?? bs.pasivos;
  const pasLp = nif?.pasivoLargoPlazo ?? [];
  const capContrib = nif?.capitalContribuido ?? bs.capital;
  const capGanado = nif?.capitalGanado ?? [];
  const hasPrior305InCapGanado = capGanado.some((a) => a.code.startsWith('305-'));

  const renderRows = (items: AccountWithBalance[], expectedNature: 'DEUDORA' | 'ACREEDORA', markPending305 = false) =>
    items.map((acc) => {
      const displayBal = signedYtd(acc, expectedNature);
      const displayName =
        markPending305 && acc.code.startsWith('305-')
          ? `${acc.name} (Pendiente traspaso de Asamblea — ejercicio anterior)`
          : acc.name;
      return (
        <button
          key={acc.id}
          type="button"
          onClick={() => onSelectAccount(acc.id)}
          title={`Ver auxiliar de ${acc.code} — ${displayName}`}
          className={`w-full py-1.5 flex justify-between gap-2 text-left text-xs hover:bg-blue-50/40 transition cursor-pointer ${
            acc.level === 2 ? 'font-bold text-slate-900 bg-slate-50/80 px-2 rounded' : 'pl-5 pr-2 text-slate-700'
          }`}
        >
          <span className="min-w-0 break-words">
            <span className={c160}>{acc.code}</span>
            {displayName}
          </span>
          <span className={`flex items-center gap-3 font-mono tabular-nums shrink-0 ${displayBal < 0 ? 'text-red-700' : ''}`}>
            <span>{formatCurrency(displayBal)}</span>
            <span className="w-12 text-right text-[11px] text-slate-600">{fmtPct(displayBal, bs.totalActivo)}</span>
          </span>
        </button>
      );
    });

  const renderSubtotal = (label: string, amount: number) => (
    <div className="pt-1.5 pb-1 border-t border-slate-200 flex justify-between gap-2 text-xs font-bold text-slate-800 px-2 bg-slate-50/70 rounded min-w-0">
      <span className="min-w-0 break-words">{label}</span>
      <span className="flex items-center gap-3 font-mono tabular-nums shrink-0">
        <span className={amount < 0 ? 'text-red-700' : ''}>{formatCurrency(amount)}</span>
        <span className="w-12 text-right text-[11px] text-slate-600">{fmtPct(amount, bs.totalActivo)}</span>
      </span>
    </div>
  );

  const resultLabel = hasPrior305InCapGanado
    ? `Resultado (${isLoss ? 'Pérdida' : 'Utilidad'}) del Ejercicio en Curso (NIF B-3)`
    : `305-01-001 Resultado (${isLoss ? 'Pérdida' : 'Utilidad'}) del Ejercicio Actual`;
  const resultRowInner = (
    <>
      <span className={onViewIncomeStatement ? 'underline decoration-dotted underline-offset-2' : undefined}>{resultLabel}</span>
      <span className="flex items-center gap-3 font-mono tabular-nums shrink-0">
        <span>{formatCurrency(bs.utilidadEjercicio)}</span>
        <span className={`w-12 text-right text-[11px] ${isLoss ? 'text-red-700' : 'text-emerald-700'}`}>
          {fmtPct(bs.utilidadEjercicio, bs.totalActivo)}
        </span>
      </span>
    </>
  );

  return {
    company, onViewIncomeStatement, selectedSegmentId, setSelectedSegmentId, segments,
    isLoadingSegment, isSegmentError, segmentError, sig, bs, activeSeg, cutoffLabel, isLoss,
    totalCapital, isBalanced, nif, actCirc, actNoCirc, pasCp, pasLp, capContrib, capGanado,
    renderRows, renderSubtotal, resultRowInner, fmtPct
  };
}

export function BalanceGeneralTab(props: BalanceGeneralTabProps) {
  const estado = useBalanceGeneral(props);
  return <ContenidoBalanceGeneral {...estado} />;
}
