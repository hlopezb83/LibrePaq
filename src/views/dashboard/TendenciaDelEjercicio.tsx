import { BarChart3 } from 'lucide-react';
import { EmptyState, SectionCard, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { useEvolucionMensual } from './DashboardTrendSection';
import { GraficaMensual } from './GraficaMensual';

export function TendenciaDelEjercicio(estado: ReturnType<typeof useEvolucionMensual>) {
  const {
    companyYear, monthlyTrend, hasTrendData
  } = estado;

  return (
    <SectionCard
      className="lg:col-span-5 flex flex-col justify-between min-w-0"
      bodyClassName="flex-1 flex flex-col justify-between"
      title="Evolución Ingresos vs Egresos"
      subtitle={`Haz clic en cualquier mes para cambiar de periodo (${companyYear})`}
      actions={
        <div className="flex items-center gap-3 text-[11px] font-semibold">
          <span className="flex items-center gap-1.5 text-slate-800">
            <span className="w-2.5 h-2.5 rounded-xs bg-blue-700 inline-block" aria-hidden="true" />
            Ingresos
          </span>
          <span className="flex items-center gap-1.5 text-slate-700">
            <span className="w-2.5 h-2.5 rounded-xs bg-slate-500 inline-block" aria-hidden="true" />
            Egresos
          </span>
        </div>
      }
    >
      <div>
        {!hasTrendData ? (
          <EmptyState
            variant="dashed"
            tone="slate"
            icon={<BarChart3 className="w-5 h-5" aria-hidden="true" />}
            title={`Sin movimientos registrados en ${companyYear}`}
            description="Contabiliza tus CFDIs o captura pólizas para visualizar el comparativo mensual de ingresos y egresos."
          />
        ) : (
          <GraficaMensual {...estado} />
        )}

        <div className="visually-hidden">
          <TableShell caption={`Evolución mensual de ingresos y egresos ${companyYear}`}>
            <thead>
              <tr>
                <th scope="col">Mes</th>
                <th scope="col">Ingresos</th>
                <th scope="col">Egresos</th>
                <th scope="col">Resultado Neto</th>
              </tr>
            </thead>
            <tbody>
              {monthlyTrend.map((item) => (
                <tr key={item.periodo}>
                  <th scope="row">{item.mesNombre}</th>
                  <td>{formatCurrency(item.ingresos)}</td>
                  <td>{formatCurrency(item.egresos)}</td>
                  <td>{formatCurrency(item.ingresos - item.egresos)}</td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        </div>
      </div>
    </SectionCard>
  );
}
