import { AlertTriangle, CheckCircle2, Layers, Percent, ShieldAlert, TrendingUp } from 'lucide-react';
import { KpiCard, SectionCard, StatusBadge, type BadgeTone } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { FiscalWorkpaperResponse } from '../../shared/types';

export interface ResicoCashBasisBannerProps {
  workpaper: FiscalWorkpaperResponse;
}

const THRESHOLD_STYLES: Record<
  'OK' | 'WARNING_80' | 'CRITICAL_95' | 'EXCEEDED',
  { tone: BadgeTone; bar: string; border: string; statusText: string }
> = {
  OK: {
    tone: 'emerald',
    bar: 'bg-emerald-600',
    border: 'border-slate-300/90',
    statusText: 'Dentro de límite anual'
  },
  WARNING_80: {
    tone: 'amber',
    bar: 'bg-amber-500',
    border: 'border-amber-300',
    statusText: 'Precaución ≥ 80% del tope'
  },
  CRITICAL_95: {
    tone: 'orange',
    bar: 'bg-orange-600',
    border: 'border-orange-300',
    statusText: 'Alerta crítica ≥ 95% del tope'
  },
  EXCEEDED: {
    tone: 'red',
    bar: 'bg-red-600',
    border: 'border-red-300',
    statusText: 'Tope anual excedido — Cambio de régimen'
  }
};

export function ResicoCashBasisBanner({ workpaper }: ResicoCashBasisBannerProps) {
  const cash = workpaper.cashBasisSummary;
  const alert = workpaper.resicoThresholdAlert;
  const iva = workpaper.ivaBreakdown;

  const showCashOrResico = Boolean(alert?.applies || cash?.isCashBasisRegime);
  const baseNoObjeto = iva?.baseNoObjeto ?? 0;
  const showIvaBreakdown = Boolean(
    iva && (iva.base8 > 0 || iva.base0 > 0 || iva.baseExento > 0 || baseNoObjeto > 0 || iva.prorationFactor < 1)
  );

  if (!showCashOrResico && !showIvaBreakdown) {
    return null;
  }

  const alertStyle = alert ? THRESHOLD_STYLES[alert.status] : THRESHOLD_STYLES.OK;
  const clampedPct = alert ? Math.min(100, Math.max(0, Math.round(alert.utilizationPct))) : 0;

  return (
    <section
      aria-label={alert?.applies ? 'Resumen de flujo de efectivo RESICO y desglose de IVA' : 'Resumen de flujo de efectivo y desglose de IVA'}
      className="space-y-3.5"
    >
      {showCashOrResico && (
        <SectionCard as="div" className={alertStyle.border} bodyClassName="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <TrendingUp className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                  Base Flujo de Efectivo ({workpaper.isrProvisional.regimenClave}){alert?.applies ? ' y Control de Topes RESICO' : ''}
                </h3>
                <p className="text-[11px] text-slate-600">
                  Comparativo entre base contable devengada y flujo cobrado/pagado (PUE + Pago 2.0 − Notas de Crédito E)
                </p>
              </div>
            </div>

            {alert?.applies && (
              <span
                role={alert.status === 'EXCEEDED' || alert.status === 'CRITICAL_95' ? 'alert' : 'status'}
                className="self-start sm:self-auto shrink-0"
              >
                <StatusBadge
                  tone={alertStyle.tone}
                  icon={
                    alert.status === 'OK' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : alert.status === 'EXCEEDED' ? (
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )
                  }
                >
                  {alertStyle.statusText}
                </StatusBadge>
              </span>
            )}
          </div>

          {cash?.isCashBasisRegime && (
            <div className={`grid grid-cols-1 sm:grid-cols-2 ${cash.retencionResico125 > 0 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-3`}>
              <KpiCard
                label="Base Contable Devengada"
                value={formatCurrency(cash.baseContableDevengada)}
                hint="Total CFDIs emitidos del periodo"
                className="p-3 sm:p-3.5 bg-slate-50"
              />
              <KpiCard
                tone="blue"
                label="Base Fiscal Flujo de Efectivo"
                value={formatCurrency(cash.ingresosCobradosFlujo)}
                valueClassName="text-blue-950"
                hint={
                  <span className="font-mono tabular-nums text-[11px] text-blue-800">
                    PUE {formatCurrency(cash.pueIngresos)} + REP {formatCurrency(cash.repIngresos)} − NC {formatCurrency(cash.creditNotesRestados)}
                  </span>
                }
                className="p-3 sm:p-3.5"
              />
              <KpiCard
                label="Deducciones Pagadas (Flujo)"
                value={formatCurrency(cash.deduccionesPagadasFlujo)}
                valueClassName="text-emerald-800"
                hint="Egresos PUE y REP pagados"
                className="p-3 sm:p-3.5 bg-slate-50"
              />
              {cash.retencionResico125 > 0 && (
                <KpiCard
                  tone="emerald"
                  label="Retención ISR 1.25% RESICO PF"
                  value={formatCurrency(cash.retencionResico125)}
                  valueClassName="text-emerald-950"
                  hint="Acreditable Art. 113-J LISR"
                  className="p-3 sm:p-3.5"
                />
              )}
            </div>
          )}

          {alert?.applies && (
            <div className="space-y-1.5 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800">
                  {alert.label || 'Tope Anual de Ingresos RESICO'} ({alert.thresholdMxn >= 35000000 ? '$35,000,000 PM' : '$3,500,000 PF'})
                </span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {formatCurrency(alert.accumulatedRevenueMxn)} / {formatCurrency(alert.thresholdMxn)} ({alert.utilizationPct.toFixed(1)}%)
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Utilización del tope anual de ingresos RESICO"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={clampedPct}
                aria-valuetext={`${alert.utilizationPct.toFixed(1)}% utilizado: ${formatCurrency(alert.accumulatedRevenueMxn)} de ${formatCurrency(alert.thresholdMxn)}`}
                className="w-full h-3 rounded-full bg-slate-200 overflow-hidden"
              >
                <div
                  className={`h-full w-full origin-left transition-transform duration-200 ease-[var(--ease-out)] ${alertStyle.bar}`}
                  style={{ transform: `scaleX(${Math.min(1, Math.max(0, clampedPct / 100))})` }}
                />
              </div>
            </div>
          )}
        </SectionCard>
      )}

      {showIvaBreakdown && iva && (
        <SectionCard as="div" bodyClassName="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2.5 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <Layers className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                Desglose Multi-Tasa de IVA y Factor de Prorrateo (Art. 5 LIVA)
              </h3>
            </div>
            <StatusBadge
              tone="emerald"
              icon={<Percent className="w-3 h-3" aria-hidden="true" />}
              className="font-mono tabular-nums self-start sm:self-auto shrink-0"
            >
              Factor Prorrateo: {(iva.prorationFactor * 100).toFixed(2)}%
            </StatusBadge>
          </div>

          <div className={`grid grid-cols-1 sm:grid-cols-3 ${baseNoObjeto > 0 ? 'lg:grid-cols-7' : 'lg:grid-cols-6'} gap-2.5`}>
            <KpiCard label="Base 16%" value={formatCurrency(iva.base16)} valueClassName="text-sm text-slate-900" className="p-2.5 sm:p-3 bg-slate-50" />
            <KpiCard label="Base 8% Frontera" value={formatCurrency(iva.base8)} valueClassName="text-sm text-slate-900" className="p-2.5 sm:p-3 bg-slate-50" />
            <KpiCard label="Base 0%" value={formatCurrency(iva.base0)} valueClassName="text-sm text-slate-900" className="p-2.5 sm:p-3 bg-slate-50" />
            <KpiCard label="Base Exento" value={formatCurrency(iva.baseExento)} valueClassName="text-sm text-slate-900" className="p-2.5 sm:p-3 bg-slate-50" />
            {baseNoObjeto > 0 && (
              <KpiCard label="Base No Objeto" value={formatCurrency(baseNoObjeto)} valueClassName="text-sm text-slate-900" className="p-2.5 sm:p-3 bg-slate-50" />
            )}
            <KpiCard label="IEPS Acreditable" value={formatCurrency(iva.iepsAcreditable)} valueClassName="text-sm text-slate-900" className="p-2.5 sm:p-3 bg-slate-50" />
            <KpiCard
              tone="emerald"
              label="IVA Acreditable"
              value={formatCurrency(iva.ivaAcreditableProrrateado)}
              valueClassName="text-sm text-emerald-950"
              hint={
                <span className="text-[11px] text-emerald-800 font-mono tabular-nums">
                  Sin prorrateo: {formatCurrency(iva.ivaAcreditableSinProrrateo)}
                </span>
              }
              className="p-2.5 sm:p-3"
            />
          </div>
        </SectionCard>
      )}
    </section>
  );
}
