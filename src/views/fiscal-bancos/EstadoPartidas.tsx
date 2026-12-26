import { Calculator, CheckCircle2, Clock } from 'lucide-react';
import { StatusBadge } from '../../components/ui';
import type { BankReconciliationResponse } from '../../shared/types';

export function EstadoPartidas({ reconData, pendingTotal, allMatched }: {
  reconData: BankReconciliationResponse; pendingTotal: number; allMatched: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
      <div className="flex items-center gap-2 text-xs font-bold text-blue-800 uppercase tracking-wider">
        <Calculator className="w-4 h-4 text-blue-700" aria-hidden="true" />
        <span>Cédula Aritmética de Conciliación Bancaria ({reconData.account.code})</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {allMatched ? (
          <span
            role="status"
            aria-label="Todos los vínculos confirmados: todas las partidas del estado de cuenta y libros contables están emparejadas"
            title="Todas las partidas del estado de cuenta y libros contables están debidamente emparejadas"
          >
            <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}>
              Movimientos vinculados (0 pendientes)
            </StatusBadge>
          </span>
        ) : pendingTotal > 0 && (
          <span
            role="status"
            aria-label={`Pendientes de conciliar: ${reconData.summary.movimientosPendientesBanco} en banco y ${reconData.summary.movimientosPendientesLibros} en libros`}
            title="Existen movimientos bancarios o partidas en tránsito pendientes de conciliar"
          >
            <StatusBadge tone="amber" icon={<Clock className="w-3.5 h-3.5" aria-hidden="true" />}>
              {reconData.summary.movimientosPendientesBanco} banco / {reconData.summary.movimientosPendientesLibros} libros pendientes
            </StatusBadge>
          </span>
        )}

        <span className="text-[11px] font-mono text-slate-600 tabular-nums">
          {reconData.summary.movimientosConciliados} de {reconData.statementLines.length} conciliadas
        </span>
      </div>
    </div>
  );
}
