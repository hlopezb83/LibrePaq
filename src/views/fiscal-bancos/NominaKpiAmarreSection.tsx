import { useNavigate } from '@tanstack/react-router';
import { AlertCircle, BookOpen, CheckCircle2, FileUp, Users } from 'lucide-react';
import { AlertBanner, Button, KpiCard, SectionCard, StatusBadge, TableShell, type BadgeTone } from '../../components/ui';
import { useUIModal } from '../../context/UIModalContext';
import { formatCurrency } from '../../lib/formatters';
import type { PayrollExtendedAmarre, SubsidioCurpAlert } from '../../shared/engine/payroll-summary.engine';
import type { PayrollPeriodSummary } from '../../shared/types/payroll-summary.types';
import { NominaReceiptsTable } from './NominaReceiptsTable';

export function NominaSubsidioAlertsBanner({ alerts }: { alerts?: SubsidioCurpAlert[] }) {
  if (!alerts || alerts.length === 0) return null;
  return (
    <AlertBanner
      tone="warning"
      liveMode="alert"
      title={`Alerta Subsidio al Empleo (${alerts.length} trabajador(es) exceden tope mensual UMA)`}
    >
      <ul className="list-disc pl-4 space-y-0.5 mt-1">
        {alerts.map((item) => (
          <li key={item.curp}>{item.alert}</li>
        ))}
      </ul>
    </AlertBanner>
  );
}

export interface NominaKpiAmarreSectionProps {
  summary: PayrollPeriodSummary;
  extendedAmarre?: PayrollExtendedAmarre;
  periodLabel: string;
  isrAccountId?: string;
}

export function NominaKpiAmarreSection({ summary, extendedAmarre, periodLabel, isrAccountId }: NominaKpiAmarreSectionProps) {
  const navigate = useNavigate();
  const { openLedger } = useUIModal();

  const rubros = extendedAmarre?.rubros ?? [];
  const diffRubros = rubros.filter((r) => r.status === 'DIFERENCIA');
  const hasAnyDiff = rubros.length > 0 ? diffRubros.length > 0 : summary.amarreStatus === 'DIFERENCIA';
  const isSinNomina = summary.amarreStatus === 'SIN_NOMINA' && !rubros.some((r) => r.librosAmount > 0);
  const amarreMeta: { tone: BadgeTone; label: string } =
    isSinNomina
      ? { tone: 'slate', label: 'SIN NÓMINA EN PERIODO' }
      : hasAnyDiff
        ? { tone: 'red', label: 'CON DIFERENCIA' }
        : { tone: 'emerald', label: 'CUADRADO vs Libros' };

  const amarreRows = [
    { label: 'ISR Retenido CFDIs (Nómina 1.2)', value: formatCurrency(summary.isrRetenidoCfdis), tone: 'text-slate-900' },
    { label: `Saldo Acreedor Libros (${summary.cuentaIsrCode})`, value: formatCurrency(summary.isrRetenidoLibros), tone: 'text-slate-900' },
    {
      label: 'Diferencia (CFDIs − Libros)',
      value: formatCurrency(summary.diferenciaIsrAmarre),
      tone: summary.diferenciaIsrAmarre === 0 ? 'text-emerald-700' : 'text-red-700'
    }
  ];

  return (
    <>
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

      <SectionCard bodyClassName="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div className="min-w-0">
            <h2 id="nomina-amarre-heading" className="text-sm font-bold text-slate-900">
              Amarre ISR Retenido por Salarios vs. Contabilidad ({summary.cuentaIsrCode})
            </h2>
            <p className="text-xs text-slate-600">
              Compara la suma de ISR retenido en CFDIs Tipo N vigentes contra los abonos del periodo en balanza
            </p>
          </div>
          <span role="status" className="self-start sm:self-auto shrink-0">
            <StatusBadge
              tone={amarreMeta.tone}
              icon={
                !isSinNomina && !hasAnyDiff ? (
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : hasAnyDiff ? (
                  <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                ) : undefined
              }
            >
              {amarreMeta.label}
            </StatusBadge>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          {amarreRows.map((row) => (
            <div key={row.label} className="bg-slate-50 p-3 rounded-xl border border-slate-200 min-w-0">
              <span className="text-[11px] font-medium text-slate-600 block">{row.label}</span>
              <span className={`text-base font-bold font-mono tabular-nums ${row.tone}`}>{row.value}</span>
            </div>
          ))}
        </div>

        {rubros.length > 0 && (
          <TableShell
            caption="Amarre contable de nómina contra libros y bancos"
            className="border border-slate-200 rounded-xl"
            tableClassName="text-xs"
          >
            <thead className="bg-slate-100 text-[11px] uppercase text-slate-600">
              <tr>
                <th scope="col" className="px-3 py-2">Rubro Contable / SAT</th>
                <th scope="col" className="px-3 py-2">Cuenta Ref</th>
                <th scope="col" className="px-3 py-2 text-right">CFDI Nómina</th>
                <th scope="col" className="px-3 py-2 text-right">Libros / Bancos</th>
                <th scope="col" className="px-3 py-2 text-right">Diferencia</th>
                <th scope="col" className="px-3 py-2 text-center">Estatus</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {rubros.map((r) => {
                const statusLabel = r.status === 'CUADRADO' ? 'Cuadrado' : r.status === 'DIFERENCIA' ? 'Diferencia' : 'Sin nómina';
                return (
                  <tr
                    key={r.key}
                    aria-label={`${r.label}: CFDI ${formatCurrency(r.cfdiAmount)}, Libros ${formatCurrency(r.librosAmount)}, estatus ${statusLabel}`}
                  >
                    <th scope="row" className="px-3 py-2 font-semibold text-slate-900 text-left">{r.label}</th>
                    <td className="px-3 py-2 font-mono text-slate-600">{r.cuentaRef}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatCurrency(r.cfdiAmount)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatCurrency(r.librosAmount)}</td>
                    <td className={`px-3 py-2 text-right font-mono tabular-nums font-bold ${r.diferencia === 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {formatCurrency(r.diferencia)}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <StatusBadge tone={r.status === 'CUADRADO' ? 'emerald' : r.status === 'DIFERENCIA' ? 'red' : 'slate'}>
                        {statusLabel}
                      </StatusBadge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </TableShell>
        )}

        {extendedAmarre && <NominaReceiptsTable extended={extendedAmarre} />}

        <NominaSubsidioAlertsBanner alerts={extendedAmarre?.subsidioAlerts} />

        {hasAnyDiff && (
          <AlertBanner
            tone="danger"
            action={
              isrAccountId && summary.amarreStatus === 'DIFERENCIA' ? (
                <Button
                  size="sm"
                  variant="danger-outline"
                  onClick={() => openLedger(isrAccountId)}
                  leftIcon={<BookOpen className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Ver Libro Mayor ({summary.cuentaIsrCode})
                </Button>
              ) : undefined
            }
          >
            {diffRubros.length > 0 ? (
              <>
                Existen discrepancias entre los CFDIs Tipo N y los registros contables en:{' '}
                <strong>{diffRubros.map((r) => r.label).join(', ')}</strong>. Revisa las pólizas de nómina y balanza del periodo.
              </>
            ) : (
              <>
                Existe una discrepancia entre el ISR retenido en los recibos Tipo N y los abonos contabilizados en la cuenta{' '}
                <strong className="font-mono">{summary.cuentaIsrCode}</strong>. Revisa las pólizas de nómina del periodo o verifica XMLs Tipo N.
              </>
            )}
          </AlertBanner>
        )}

        {isSinNomina && (
          <AlertBanner
            tone="info"
            action={
              <Button
                size="sm"
                variant="primary"
                onClick={() => void navigate({ to: '/add' })}
                leftIcon={<FileUp className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                Ir a Bóveda Digital (ADD)
              </Button>
            }
          >
            No se encontraron recibos de nómina (CFDI Tipo N) vigentes en el periodo {periodLabel}. Si pagaste sueldos, importa los XMLs correspondientes en la <strong>Bóveda Digital (ADD)</strong>.
          </AlertBanner>
        )}
      </SectionCard>
    </>
  );
}
