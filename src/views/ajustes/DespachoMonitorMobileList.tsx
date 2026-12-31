import { CheckCircle2 } from 'lucide-react';
import { StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { AccionesDespacho, PeriodoDespacho, retencionesDia17, type DespachoMonitorProps } from './IndicadoresDespacho';
import { c31, c33, c35 } from '../../components/ui/cls';

export function DespachoMonitorMobileList({
  rows,
  activeCompanyId,
  onSelectCompany,
  onDrillDown,
  renderOverallPill,
  renderFielBadge
}: DespachoMonitorProps) {
  return (
    <div className="md:hidden divide-y divide-slate-200">
      {rows.map((row) => {
        const isActive = row.companyId === activeCompanyId;
        const dia17Total = row.isrNetoAPagar + row.ivaNetoAPagar + retencionesDia17(row);
        return (
          <div
            key={row.companyId}
            className={`p-4 space-y-3 text-xs ${isActive ? 'bg-blue-50/60' : 'bg-white'}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                  <span className="break-words">{row.companyName}</span>
                  {isActive && (
                    <StatusBadge tone="blue" shape="tag">
                      Activa
                    </StatusBadge>
                  )}
                </div>
                <div className={c31}>{row.rfc}</div>
              </div>
              {renderOverallPill(row.overallTrafficLight)}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums text-[11px]">
              <PeriodoDespacho row={row} />
              {renderFielBadge(row.fielStatus, row.fielDaysRemaining)}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded-xl p-2.5">
              <div>
                <span className="text-slate-600 block">CFDIs Pend.</span>
                <strong className={c33}>{row.pendingCfdisCount}</strong>
              </div>
              <div>
                <span className="text-slate-600 block">Bancos Pend.</span>
                <strong className={c33}>{row.pendingBankLinesCount}</strong>
              </div>
              <div>
                <span className="text-slate-600 block">Día 17 estimado</span>
                {row.dia17Ready ? (
                  <strong className="font-mono tabular-nums text-emerald-800 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                    {formatCurrency(dia17Total)}
                  </strong>
                ) : (
                  <span className="text-amber-800 font-semibold">Pendiente</span>
                )}
              </div>
            </div>

            <div className={c35}>
              <AccionesDespacho mobile row={row} isActive={isActive} onDrillDown={onDrillDown} onSelectCompany={onSelectCompany} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
