import type { DashboardSummary } from '../../shared/types';
import { TendenciaDelEjercicio } from './TendenciaDelEjercicio';

export interface DashboardTrendSectionProps {
  companyYear: number;
  currentPeriod: number;
  monthlyTrend: DashboardSummary['monthlyTrend'];
  maxBar: number;
  onUpdatePeriod: (year: number, period: number) => void;
}

export function useEvolucionMensual({
  companyYear,
  currentPeriod,
  monthlyTrend,
  maxBar,
  onUpdatePeriod
}: DashboardTrendSectionProps) {
  const hasTrendData = monthlyTrend.some((m) => m.ingresos > 0 || m.egresos > 0);
  const midBar = Math.round(maxBar / 2);
  const isCierreAnual = currentPeriod === 13;
  const activeItem = isCierreAnual
    ? undefined
    : (monthlyTrend.find((m) => m.periodo === currentPeriod) ?? monthlyTrend[0]);
  const activeNeto = activeItem ? activeItem.ingresos - activeItem.egresos : 0;

  return {
    companyYear, currentPeriod, monthlyTrend, maxBar, onUpdatePeriod, hasTrendData, midBar,
    isCierreAnual, activeItem, activeNeto
  };
}

export function DashboardTrendSection(props: DashboardTrendSectionProps) {
  const estado = useEvolucionMensual(props);
  return <TendenciaDelEjercicio {...estado} />;
}
