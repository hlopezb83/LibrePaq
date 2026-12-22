import { SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { FiscalWorkpaperResponse } from '../../shared/types';

export function PapelDia17IvaCard({ workpaper }: { workpaper: FiscalWorkpaperResponse }) {
  const ivaRetEnterado = workpaper.ivaDefinitivo.ivaRetenidoEnteradoMesAnterior ?? 0;
  const hasProration = Boolean(workpaper.ivaBreakdown && workpaper.ivaBreakdown.prorationFactor < 1);
  const art5 = workpaper.art5IvaBreakdown;
  return (
    <SectionCard as="div" bodyClassName="space-y-2.5">
      <div className="border-b border-slate-200 pb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-800">
          2. Determinación Definitiva de IVA (Flujo)
        </h3>
        <StatusBadge tone="emerald" shape="tag" className="shrink-0">LIVA Art. 1-B / 5</StatusBadge>
      </div>
      <dl className="space-y-1.5 text-xs font-mono tabular-nums">
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">(+) IVA Trasladado Cobrado:</dt>
          <dd className="font-semibold text-slate-900">{formatCurrency(workpaper.ivaDefinitivo.ivaTrasladadoCobrado)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">(-) IVA acreditable del periodo (incluye enteros aprobados)</dt>
          <dd className="text-emerald-700">-{formatCurrency(workpaper.ivaDefinitivo.ivaAcreditablePagado)}</dd>
        </div>
        {ivaRetEnterado > 0 && (
          <div className="flex justify-between text-[11px] text-emerald-800 pl-3">
            <dt className="font-sans">Incluye IVA retenido con aplicación aprobada (Art. 5-IV):</dt>
            <dd className="font-semibold">{formatCurrency(ivaRetEnterado)}</dd>
          </div>
        )}
        {hasProration && workpaper.ivaBreakdown && (
          <div className="flex justify-between text-[11px] text-amber-800">
            <dt className="font-sans">Proporción Acreditable Art. 5 LIVA:</dt>
            <dd className="font-semibold">{(workpaper.ivaBreakdown.prorationFactor * 100).toFixed(2)}%</dd>
          </div>
        )}
        {hasProration && art5 && (
          <div className="pl-3 space-y-1 border-l-2 border-amber-200 text-[11px] text-slate-700">
            <div className="flex justify-between">
              <dt className="font-sans">IVA 100% Gravado (Intacto Art. 5-V):</dt>
              <dd className="font-semibold text-emerald-700">{formatCurrency(art5.ivaAcreditableIntacto)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="font-sans">IVA Mixto Prorrateado (de {formatCurrency(art5.ivaAcreditableMixtoSinProrrateo)}):</dt>
              <dd className="font-semibold text-amber-800">{formatCurrency(art5.ivaAcreditableMixtoProrrateado)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="font-sans">IVA Exento No Acreditable:</dt>
              <dd className="font-semibold text-slate-800">{formatCurrency(art5.ivaExentoNoAcreditable)}</dd>
            </div>
          </div>
        )}
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">(-) IVA Retenido Acreditable (por Clientes):</dt>
          <dd className="text-emerald-700">-{formatCurrency(workpaper.ivaDefinitivo.ivaRetenidoAcreditable ?? 0)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="font-sans text-slate-600">(-) Saldo a Favor IVA Acreditado:</dt>
          <dd className="text-emerald-700">-{formatCurrency(workpaper.ivaDefinitivo.saldoFavorIvaAcreditable)}</dd>
        </div>
        <div className="flex justify-between pt-2 border-t border-slate-200 text-sm">
          <dt className="font-sans font-bold text-slate-900">
            {workpaper.ivaDefinitivo.ivaNetoAPagar > 0 ? 'IVA DEFINITIVO A CARGO:' : 'SALDO A FAVOR IVA DEL MES:'}
          </dt>
          <dd className={`font-bold ${workpaper.ivaDefinitivo.ivaNetoAPagar > 0 ? 'text-blue-800' : 'text-emerald-800'}`}>
            {formatCurrency(
              workpaper.ivaDefinitivo.ivaNetoAPagar > 0
                ? workpaper.ivaDefinitivo.ivaNetoAPagar
                : (workpaper.ivaDefinitivo.saldoFavorIvaMes ?? workpaper.ivaDefinitivo.saldoFavorIvaRemanente)
            )}
          </dd>
        </div>
        {workpaper.ivaDefinitivo.ivaNetoAPagar === 0 &&
          workpaper.ivaDefinitivo.saldoFavorIvaRemanente > (workpaper.ivaDefinitivo.saldoFavorIvaMes ?? 0) && (
            <div className="flex justify-between text-[11px] text-slate-600">
              <dt className="font-sans">Saldo a Favor Acumulado (Próx. Mes):</dt>
              <dd className="font-semibold text-emerald-700">{formatCurrency(workpaper.ivaDefinitivo.saldoFavorIvaRemanente)}</dd>
            </div>
          )}
      </dl>
    </SectionCard>
  );
}
