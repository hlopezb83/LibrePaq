import { Users } from 'lucide-react';
import { KpiCard } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { NominaKpiAmarreSectionProps } from './NominaKpiAmarreSection';

type NominaIndicadoresProps = Pick<NominaKpiAmarreSectionProps,
  'summary' | 'periodLabel'
>;

export function NominaIndicadores({
  summary, periodLabel
}: NominaIndicadoresProps) {
  return (
    <section aria-labelledby="nomina-kpi-heading" className="space-y-2">
      <h2 id="nomina-kpi-heading" className="visually-hidden">Resumen mensual de Nómina 1.2</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Recibos Timbrados (Tipo N)"
          value={String(summary.nominaCount)}
          icon={<Users className="w-4 h-4" aria-hidden="true" />}
          hint={`Periodo ${periodLabel}`}
        />
        <KpiCard
          label="Total Percepciones"
          value={formatCurrency(summary.totalPercepciones)}
          hint={`IMSS Obrero est.: ${formatCurrency(summary.imssObreroEstimado)}`}
        />
        <KpiCard
          label="Subsidio al Empleo / Otros Pagos"
          value={formatCurrency(summary.totalSubsidioEmpleo)}
          valueClassName="text-blue-700"
          hint="Complemento Nómina 1.2"
        />
        <KpiCard
          label="Neto Pagado"
          value={formatCurrency(summary.totalNetoPagado)}
          valueClassName="text-emerald-700"
          hint={`ISR retenido: ${formatCurrency(summary.isrRetenidoCfdis)}`}
        />
      </div>
    </section>
  );
}
