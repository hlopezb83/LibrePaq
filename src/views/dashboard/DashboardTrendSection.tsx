import { Button } from '../../components/ui';
import type { DashboardSummary } from '../../shared/types';
import { TendenciaDelEjercicio } from './TendenciaDelEjercicio';

export interface DashboardTrendSectionProps {
  unavailable?: boolean;
  onRetry?: () => void;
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
  if (props.unavailable) return (
    <section role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <p className="mb-2">Tendencia no disponible. No se pudieron consultar los meses del ejercicio.</p>
      <Button variant="secondary" onClick={props.onRetry}>Reintentar</Button>
    </section>
  );
  return <TendenciaDelEjercicio {...estado} />;
}
