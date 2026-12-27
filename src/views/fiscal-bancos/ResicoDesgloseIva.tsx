import { Layers, Percent } from 'lucide-react';
import { KpiCard, SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { FiscalWorkpaperResponse } from '../../shared/types';
import { c169, c189, c199 } from '../../components/ui/cls';

type ResicoDesgloseIvaProps = {
  iva: NonNullable<FiscalWorkpaperResponse['ivaBreakdown']>;
  baseNoObjeto: number;
};

export function ResicoDesgloseIva({
  iva, baseNoObjeto
}: ResicoDesgloseIvaProps) {
  return (
    <SectionCard as="div" bodyClassName="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2.5 min-w-0">
        <div className={c169}>
          <Layers className={c199} aria-hidden="true" />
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
        <KpiCard label="Base 16%" value={formatCurrency(iva.base16)} valueClassName="text-sm text-slate-900" className={c189} />
        <KpiCard label="Base 8% Frontera" value={formatCurrency(iva.base8)} valueClassName="text-sm text-slate-900" className={c189} />
        <KpiCard label="Base 0%" value={formatCurrency(iva.base0)} valueClassName="text-sm text-slate-900" className={c189} />
        <KpiCard label="Base Exento" value={formatCurrency(iva.baseExento)} valueClassName="text-sm text-slate-900" className={c189} />
        {baseNoObjeto > 0 && (
          <KpiCard label="Base No Objeto" value={formatCurrency(baseNoObjeto)} valueClassName="text-sm text-slate-900" className={c189} />
        )}
        <KpiCard label="IEPS Acreditable" value={formatCurrency(iva.iepsAcreditable)} valueClassName="text-sm text-slate-900" className={c189} />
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
  );
}
