import { SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { fromCents, toCents } from '../../shared/accounting-engine';
import type { FiscalWorkpaperResponse } from '../../shared/types';
export { PapelDia17IvaCard } from './PapelDia17IvaCard';
export { PapelDia17UsdCard } from './PapelDia17UsdCard';

export function PapelDia17IsrCard({ workpaper, period }: { workpaper: FiscalWorkpaperResponse; period: number }) {
  const isPersonaFisica = workpaper.company.rfc.trim().length === 13;
  const isResico = workpaper.isrProvisional.esResico;
  const isResicoPf = isResico && isPersonaFisica;
  const isResicoPm = isResico && !isPersonaFisica;
  const isPfGeneral = isPersonaFisica && !isResico;
  const dedAcum =
    workpaper.isrProvisional.deduccionesAcumuladasEjercicio ??
    workpaper.isrProvisional.deduccionesAutorizadasPeriodo;
  const isrMethodLabel = isResicoPf
    ? 'RESICO PF Flujo'
    : isResicoPm
      ? 'RESICO PM Flujo'
      : isPfGeneral
        ? 'Art. 106 LISR — Tarifa Progresiva'
        : 'Art. 14 C.U.';

  const isrRetBancos = workpaper.isrProvisional.isrRetenidoBancos ?? 0;
  const isrRetTerceros = isrRetBancos > 0 ? Math.max(0, workpaper.isrProvisional.isrRetenidoPeriodo - isrRetBancos) : workpaper.isrProvisional.isrRetenidoPeriodo;

  return (
    <SectionCard as="div" bodyClassName="space-y-2.5">
      <div className="border-b border-slate-200 pb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-blue-800">1. Pago Provisional ISR ({isrMethodLabel})</h3>
        <StatusBadge tone="blue" shape="tag" className="shrink-0">Tasa {workpaper.isrProvisional.tasaIsrPct}%</StatusBadge>
      </div>
      <dl className="space-y-1.5 text-xs font-mono tabular-nums">
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">Ingresos Nominales del Mes:</dt>
          <dd className="font-semibold text-slate-900">{formatCurrency(workpaper.isrProvisional.ingresosPeriodo)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">Ingresos Acumulados (P01-P{String(period).padStart(2, '0')}):</dt>
          <dd className="font-semibold text-slate-900">{formatCurrency(workpaper.isrProvisional.ingresosAcumuladosEjercicio)}</dd>
        </div>
        {!isResicoPf && (isResicoPm || isPfGeneral) && (
          <>
            <div className="flex justify-between">
              <dt className="font-sans text-slate-600">(-) Deducciones del Mes:</dt>
              <dd className="font-semibold text-slate-900">-{formatCurrency(workpaper.isrProvisional.deduccionesAutorizadasPeriodo)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="font-sans text-slate-600">(-) Deducciones Acumuladas (P01-P{String(period).padStart(2, '0')}):</dt>
              <dd className="font-semibold text-slate-900">-{formatCurrency(dedAcum)}</dd>
            </div>
          </>
        )}
        {!isResicoPf && (
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">
              {isResicoPm || isPfGeneral
                ? '(=) Utilidad Fiscal (Ing. - Ded.):'
                : `(x) Coeficiente Utilidad (${workpaper.isrProvisional.coeficienteUtilidadAplicado.toFixed(4)}):`}
            </dt>
            <dd className="font-semibold text-slate-900">
              {formatCurrency(
                (workpaper.isrProvisional.ptuPagadaAplicada ?? 0) > 0
                  ? fromCents(
                      toCents(workpaper.isrProvisional.utilidadFiscalEstimada) +
                        toCents(workpaper.isrProvisional.ptuPagadaAplicada ?? 0)
                    )
                  : workpaper.isrProvisional.utilidadFiscalEstimada
              )}
            </dd>
          </div>
        )}
        {!isResicoPf && (workpaper.isrProvisional.ptuPagadaAplicada ?? 0) > 0 && (
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">(-) PTU Pagada Deducible:</dt>
            <dd className="text-emerald-700">-{formatCurrency(workpaper.isrProvisional.ptuPagadaAplicada ?? 0)}</dd>
          </div>
        )}
        {!isResicoPf && (
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">(-) Pérdidas Fiscales Amortizadas:</dt>
            <dd className="text-emerald-700">-{formatCurrency(workpaper.isrProvisional.perdidasFiscalesAplicadas)}</dd>
          </div>
        )}
        <div className="flex justify-between pt-1 border-t border-slate-100">
          <dt className="font-sans font-semibold text-slate-800">(=) Base Gravable ISR:</dt>
          <dd className="font-bold text-slate-900">{formatCurrency(workpaper.isrProvisional.baseGravableIsr)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">(=) ISR Causado del Periodo:</dt>
          <dd className="font-semibold text-slate-900">{formatCurrency(workpaper.isrProvisional.isrCausado)}</dd>
        </div>
        {!isResicoPf && (
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">(-) Pagos Prov. Anteriores:</dt>
            <dd className="text-emerald-700">-{formatCurrency(workpaper.isrProvisional.pagosProvisionalesPrevios)}</dd>
          </div>
        )}
        {isrRetBancos > 0 ? (
          <>
            <div className="flex justify-between">
              <dt className="font-sans text-slate-600">(-) ISR Retenido por Terceros:</dt>
              <dd className="text-emerald-700">-{formatCurrency(isrRetTerceros)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="font-sans text-slate-600">(-) ISR Retenido por Bancos (Art. 54 LISR):</dt>
              <dd className="text-emerald-700">-{formatCurrency(isrRetBancos)}</dd>
            </div>
          </>
        ) : (
          <div className="flex justify-between">
            <dt className="font-sans text-slate-600">(-) ISR Retenido por Clientes:</dt>
            <dd className="text-emerald-700">-{formatCurrency(workpaper.isrProvisional.isrRetenidoPeriodo)}</dd>
          </div>
        )}
        <div className="flex justify-between pt-2 border-t border-slate-200 text-sm">
          <dt className="font-sans font-bold text-slate-900">ISR A CARGO DÍA 17:</dt>
          <dd className="font-bold text-blue-800">{formatCurrency(workpaper.isrProvisional.isrNetoAPagar)}</dd>
        </div>
      </dl>
    </SectionCard>
  );
}
