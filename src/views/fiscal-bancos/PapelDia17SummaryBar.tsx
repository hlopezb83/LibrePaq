import { SectionCard, StatusBadge } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { formatCurrency } from '../../lib/formatters';
import { roundArt20Cff } from '../../shared/engine/sat-dyp-formatter';
import type { FiscalWorkpaperResponse, RetencionDesgloseItem } from '../../shared/types';

export interface PapelDia17SummaryBarProps {
  cap: FiscalWorkpaperResponse['resumenLineaCapturaSat'];
  saldoFavorIvaRemanente?: number;
  year?: number;
  period?: number;
  retencionesDesglose?: RetencionDesgloseItem[];
}

export function PapelDia17SummaryBar({
  cap,
  saldoFavorIvaRemanente = 0,
  retencionesDesglose
}: PapelDia17SummaryBarProps) {
  const retencionesTotal = cap.retencionesIsrPorEnterar + cap.retencionesIvaPorEnterar;
  const isrEntero = roundArt20Cff(cap.isrProvisionalAPagar);
  const ivaEntero = roundArt20Cff(cap.ivaDefinitivoAPagar);
  const retEntero =
    retencionesDesglose && retencionesDesglose.length > 0
      ? retencionesDesglose.reduce((sum, item) => sum + roundArt20Cff(item.amount), 0)
      : roundArt20Cff(cap.retencionesIsrPorEnterar) + roundArt20Cff(cap.retencionesIvaPorEnterar);
  const totalEntero = isrEntero + ivaEntero + retEntero;

  return (
    <SectionCard as="div" className="text-slate-900" bodyClassName="space-y-3 text-xs">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
          <div className="inline-flex items-center gap-3">
            <div>
              <span className="text-[11px] font-sans font-bold uppercase text-slate-600 block">
                ISR Provisional
              </span>
              <div className="flex items-center gap-1.5">
                <strong className="text-sm text-slate-900">{formatCurrency(cap.isrProvisionalAPagar)}</strong>
                <CopyableChip
                  value={String(isrEntero)}
                  label={`$${isrEntero.toLocaleString('es-MX')}`}
                  copyKey="dia17-isr"
                  ariaLabel={`Copiar ISR Provisional entero Art. 20 CFF: ${isrEntero}`}
                  title="Copiar entero Art. 20 CFF para DyP SAT"
                />
              </div>
            </div>
          </div>
          <div className="inline-flex items-center gap-3">
            <span className="text-slate-600 font-bold text-sm" aria-hidden="true">+</span>
            <div>
              <span className="text-[11px] font-sans font-bold uppercase text-slate-600 block">
                IVA Definitivo
              </span>
              <div className="flex items-center gap-1.5">
                <strong className="text-sm text-slate-900">{formatCurrency(cap.ivaDefinitivoAPagar)}</strong>
                <CopyableChip
                  value={String(ivaEntero)}
                  label={`$${ivaEntero.toLocaleString('es-MX')}`}
                  copyKey="dia17-iva"
                  ariaLabel={`Copiar IVA Definitivo entero Art. 20 CFF: ${ivaEntero}`}
                  title="Copiar entero Art. 20 CFF para DyP SAT"
                />
              </div>
              {saldoFavorIvaRemanente > 0 && cap.ivaDefinitivoAPagar === 0 && (
                <span className="block font-sans text-[11px] font-medium text-emerald-800">
                  Saldo a favor remanente: {formatCurrency(saldoFavorIvaRemanente)}
                </span>
              )}
            </div>
          </div>
          <div className="inline-flex items-center gap-3">
            <span className="text-slate-600 font-bold text-sm" aria-hidden="true">+</span>
            <div>
              <span className="text-[11px] font-sans font-bold uppercase text-slate-600 block">
                Ret. ISR + IVA
              </span>
              <div className="flex items-center gap-1.5">
                <strong className="text-sm text-slate-900">
                  {formatCurrency(retencionesTotal)}
                </strong>
                <CopyableChip
                  value={String(retEntero)}
                  label={`$${retEntero.toLocaleString('es-MX')}`}
                  copyKey="dia17-ret"
                  ariaLabel={`Copiar Retenciones entero Art. 20 CFF: ${retEntero}`}
                  title="Copiar entero Art. 20 CFF para DyP SAT"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="inline-flex items-center gap-3">
          <span className="text-blue-700 font-bold text-sm hidden lg:inline" aria-hidden="true">=</span>
          <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 bg-blue-50/70 px-4 py-2.5 rounded-xl border border-blue-200 w-full lg:w-auto">
            <span className="font-sans font-bold text-blue-900 uppercase text-[11px]">
              Total Estimado Línea de Captura Día 17:
            </span>
            <span className="font-mono tabular-nums text-base font-extrabold text-blue-900">
              {formatCurrency(cap.totalEstimadoDia17)}
            </span>
            <CopyableChip
              value={String(totalEntero)}
              label={`$${totalEntero.toLocaleString('es-MX')}`}
              copyKey="dia17-total"
              ariaLabel={`Copiar Total Línea de Captura entero Art. 20 CFF: ${totalEntero}`}
              title="Copiar entero Art. 20 CFF para DyP SAT"
            />
          </div>
        </div>
      </div>

      {retencionesDesglose && retencionesDesglose.length > 0 && (
        <div className="pt-2.5 border-t border-slate-200 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="text-slate-700 font-semibold uppercase tracking-wide mr-1">
            Desglose Retenciones DyP (216-*):
          </span>
          {retencionesDesglose.map((r) => (
            <StatusBadge
              key={`${r.code}-${r.satGroupCode}`}
              tone="slate"
              className="bg-slate-50 font-mono tabular-nums gap-1.5"
            >
              <span className="text-blue-700 font-bold">{r.satGroupCode}</span>
              <span className="font-sans text-slate-700 font-normal">{r.name}:</span>
              <strong className="text-slate-900">{formatCurrency(r.amount)}</strong>
            </StatusBadge>
          ))}
        </div>
      )}
    </SectionCard>
  );
}
