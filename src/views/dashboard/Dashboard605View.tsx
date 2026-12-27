import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  CloudDownload,
  FileSpreadsheet,
  LayoutDashboard,
  Receipt,
  ShieldCheck,
  Wallet
} from 'lucide-react';
import { AlertBanner, EmptyState, KpiCard, LoadingState, PageHeader, SectionCard, StatusBadge, TableShell, getButtonClasses } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { apiClient } from '../../lib/api-client';
import { formatCurrency } from '../../lib/formatters';
import { useSueldos605ManualInputs } from '../../lib/regime-605-mode';
import { computeSueldos605AnnualSummary } from '../../shared/engine/sueldos-605.engine';

export function Dashboard605View() {
  const { activeCompany, activeCompanyId } = useCompany();
  const ejercicio = activeCompany?.currentYear ?? new Date().getFullYear();
  const { inputs } = useSueldos605ManualInputs(activeCompanyId, ejercicio);

  const { data: cfdis = [], isLoading } = useQuery({
    queryKey: ['cfdis', activeCompanyId],
    queryFn: () => apiClient.getCfdis(activeCompanyId),
    enabled: Boolean(activeCompanyId)
  });

  const summary = useMemo(
    () => computeSueldos605AnnualSummary({ cfdis, ejercicio, manualInputs: inputs }),
    [cfdis, ejercicio, inputs]
  );

  const saldoAbs = Math.abs(summary.saldoFinal);
  const resultadoLabel =
    summary.resultadoTipo === 'SALDO_A_FAVOR'
      ? 'ISR Estimado a Favor'
      : summary.resultadoTipo === 'ISR_A_CARGO'
      ? 'ISR Estimado a Cargo'
      : 'ISR Anual en Cero';

  return (
    <div className="space-y-4">
      <PageHeader
        icon={<LayoutDashboard className="w-5 h-5" aria-hidden="true" />}
        title={`Mi Resumen Fiscal ${ejercicio}`}
        subtitle={`${activeCompany?.name || ''} · Régimen 605 Sueldos y Salarios`}
        titleBadge={<StatusBadge tone="emerald">Modo Asalariado 605</StatusBadge>}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/add" className={getButtonClasses('secondary', 'md')}>
              <CloudDownload className="w-4 h-4" aria-hidden="true" />
              <span>Descargar XMLs del SAT</span>
            </Link>
            <Link to="/reportes" className={getButtonClasses('primary', 'md')}>
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              <span>Preparar Declaración Anual</span>
            </Link>
          </div>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Ingresos Nómina (Gravado)"
          value={isLoading ? '...' : formatCurrency(summary.totalGravado)}
          hint={`Exento: ${formatCurrency(summary.totalExento)} · ${summary.recibosCount} recibo(s)`}
          icon={<Wallet className="w-4 h-4 text-blue-700" aria-hidden="true" />}
          tone="blue"
        />
        <KpiCard
          label="ISR Retenido por Patrones"
          value={isLoading ? '...' : formatCurrency(summary.totalIsrRetenido)}
          hint={`Nómina: ${formatCurrency(summary.totalIsrRetenidoNomina)}`}
          icon={<ShieldCheck className="w-4 h-4 text-blue-700" aria-hidden="true" />}
          tone="blue"
        />
        <KpiCard
          label="Deducciones Personales Aplicadas"
          value={isLoading ? '...' : formatCurrency(summary.totalDeduccionesAplicadas)}
          hint={`Tope Art. 151: ${formatCurrency(summary.topeGlobalArt151)}`}
          icon={<Receipt className="w-4 h-4 text-emerald-700" aria-hidden="true" />}
          tone="emerald"
        />
        <KpiCard
          label={resultadoLabel}
          value={isLoading ? '...' : formatCurrency(saldoAbs)}
          hint={`ISR Causado Art. 152: ${formatCurrency(summary.isrCausado)}`}
          icon={<CheckCircle2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />}
          tone={summary.resultadoTipo === 'ISR_A_CARGO' ? 'amber' : 'emerald'}
        />
      </div>

      {summary.alerts.map((al) => (
        <AlertBanner
          key={al.id}
          tone={al.tone === 'danger' ? 'danger' : 'warning'}
          title={al.title}
          icon={<AlertTriangle className="w-4 h-4" aria-hidden="true" />}
        >
          {al.detail}
        </AlertBanner>
      ))}

      <SectionCard
        title="Obligación de Declaración Anual"
        subtitle="Evaluación automática con base en tus recibos de nómina e intereses del ejercicio."
        badge={
          <StatusBadge tone={summary.obligadoDeclaracionAnual ? 'amber' : 'emerald'}>
            {summary.obligadoDeclaracionAnual ? 'Obligado a presentar' : 'Presentación opcional'}
          </StatusBadge>
        }
      >
        <ul className="space-y-1.5 text-xs text-slate-700">
          {summary.motivosObligacion.length > 0 ? (
            summary.motivosObligacion.map((m, i) => (
              <li key={i} className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                <span>{m}</span>
              </li>
            ))
          ) : (
            <li>Descarga tus recibos de nómina y facturas personales (D01–D10) para calcular tu saldo anual.</li>
          )}
        </ul>
      </SectionCard>

      <SectionCard
        title="Desglose por Patrón / Retenedor"
        subtitle="Resumen automático de tus XML tipo N (Nómina 1.2) vigentes en el ejercicio."
        actions={
          <Link to="/reportes" className="text-xs font-semibold text-blue-700 hover:underline inline-flex items-center gap-1">
            <span>Ver papel de trabajo completo</span>
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        }
      >
        {isLoading ? (
          <LoadingState className="border-0! shadow-none!" title="Calculando resumen por patrón…" />
        ) : summary.employers.length === 0 ? (
          <EmptyState
            icon={<Building2 className="w-5 h-5" aria-hidden="true" />}
            tone="blue"
            title="Sin recibos de nómina en el ejercicio"
            description={`Aún no hay recibos de nómina descargados para ${ejercicio}. Ve a Mis Comprobantes SAT para descargarlos.`}
          />
        ) : (
          <TableShell caption="Ingresos y retenciones por patrón" tableClassName="text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-3 py-2 font-semibold">Patrón</th>
                <th className="text-right px-3 py-2 font-semibold">Recibos</th>
                <th className="text-right px-3 py-2 font-semibold">Gravado</th>
                <th className="text-right px-3 py-2 font-semibold">Exento</th>
                <th className="text-right px-3 py-2 font-semibold">ISR Retenido</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {summary.employers.map((emp) => (
                <tr key={emp.rfc} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2.5">
                    <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                      <span className="truncate max-w-xs">{emp.nombre}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-600">{emp.rfc}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{emp.recibosCount}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatCurrency(emp.gravado)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatCurrency(emp.exento)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                    {formatCurrency(emp.isrRetenido)}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </SectionCard>
    </div>
  );
}
