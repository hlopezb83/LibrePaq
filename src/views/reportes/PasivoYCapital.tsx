import { SectionCard } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { useBalanceGeneral } from './BalanceGeneralTab';

type Estado = ReturnType<typeof useBalanceGeneral>;

type Props = {
  estado: Estado;
};

export function PasivoYCapital({
  estado
}: Props) {
  const {
    onViewIncomeStatement, bs, isLoss, totalCapital, nif, pasCp, pasLp, capContrib, capGanado,
    renderRows, renderSubtotal, resultRowInner, fmtPct
  } = estado;
  return (
    <SectionCard as="div" bodyClassName="h-full flex flex-col justify-between space-y-5">
      <div className="space-y-5">
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-900 bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl">
            <span>200 — Pasivo (Obligaciones)</span>
            <span className="font-mono text-[11px] text-slate-600">Saldo | % Activo</span>
          </div>
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-blue-900 px-2">Pasivo a Corto Plazo</div>
            <div className="divide-y divide-slate-100">
              {pasCp.length === 0 ? <p className="text-xs text-slate-600 italic py-2 px-2">Sin cuentas de pasivo a corto plazo.</p> : renderRows(pasCp, 'ACREEDORA')}
            </div>
            {nif && renderSubtotal('Total Pasivo a Corto Plazo', nif.totalPasivoCortoPlazo)}
          </div>
          {(pasLp.length > 0 || (nif && Math.abs(nif.totalPasivoLargoPlazo) >= 0.01)) && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-blue-900 px-2">Pasivo a Largo Plazo</div>
              <div className="divide-y divide-slate-100">{renderRows(pasLp, 'ACREEDORA')}</div>
              {nif && renderSubtotal('Total Pasivo a Largo Plazo', nif.totalPasivoLargoPlazo)}
            </div>
          )}
          {renderSubtotal('Total Pasivo', bs.totalPasivo)}
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-900 bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl">
            <span>300 — Capital Contable (Patrimonio)</span>
            <span className="font-mono text-[11px] text-slate-600">Saldo | % Activo</span>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-blue-900 px-2">Capital Contribuido</div>
            <div className="divide-y divide-slate-100">
              {capContrib.length === 0 ? <p className="text-xs text-slate-600 italic py-2 px-2">Sin movimientos en Capital Contribuido.</p> : renderRows(capContrib, 'ACREEDORA')}
            </div>
            {nif && renderSubtotal('Total Capital Contribuido', nif.totalCapitalContribuido)}
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-blue-900 px-2">Capital Ganado</div>
            <div className="divide-y divide-slate-100">
              {renderRows(capGanado, 'ACREEDORA', true)}
              {onViewIncomeStatement ? (
                <button
                  type="button"
                  onClick={onViewIncomeStatement}
                  title="Abrir Estado de Resultados (NIF B-3) para auditar el origen del resultado"
                  className={`w-full py-2 pl-5 pr-2 flex justify-between gap-2 text-left text-xs font-bold rounded transition cursor-pointer hover:ring-1 hover:ring-blue-400 ${
                    isLoss ? 'text-red-800 bg-red-50/70' : 'text-emerald-800 bg-emerald-50/60'
                  }`}
                >
                  {resultRowInner}
                </button>
              ) : (
                <div
                  className={`py-2 pl-5 pr-2 flex justify-between gap-2 text-xs font-bold rounded ${
                    isLoss ? 'text-red-800 bg-red-50/70' : 'text-emerald-800 bg-emerald-50/60'
                  }`}
                >
                  {resultRowInner}
                </div>
              )}
            </div>
            {nif && renderSubtotal('Total Capital Ganado', nif.totalCapitalGanado)}
          </div>

          {renderSubtotal('Total Capital Contable', totalCapital)}
        </div>
      </div>

      <div className="pt-3 border-t-2 border-slate-900 flex justify-between items-center text-sm font-bold text-slate-900">
        <span>TOTAL PASIVO + CAPITAL</span>
        <span className="flex items-center gap-3 font-mono tabular-nums text-base text-blue-800 shrink-0">
          <span>{formatCurrency(bs.totalPasivoMasCapital)}</span>
          <span className="w-12 text-right text-xs text-slate-600">{fmtPct(bs.totalPasivoMasCapital, bs.totalActivo)}</span>
        </span>
      </div>
    </SectionCard>
  );
}
