import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { Kbd, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { usePieEditor } from './PolizaEditorFooter';

type Estado = ReturnType<typeof usePieEditor>;

type Props = {
  estado: Estado;
};

export function TotalesDelAsiento({
  estado
}: Props) {
  const {
    isBalanced, totalCargos, totalAbonos, difference, missingAccountCount, isEmpty
  } = estado;
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="flex-1 flex flex-wrap items-center gap-2 min-w-[min(260px,100%)]"
    >
      {isBalanced ? (
        <>
          {estado.classificationPending || missingAccountCount > 0 ?
            <span className="text-xs text-slate-600">Sumas iguales</span> :
            <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}>
              Sumas iguales
            </StatusBadge>}
          <span className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-600 font-mono tabular-nums">
            <span className="whitespace-nowrap">Cargos: {formatCurrency(totalCargos)}</span>
            <span className="whitespace-nowrap">Abonos: {formatCurrency(totalAbonos)}</span>
            <span className="whitespace-nowrap">Dif: {formatCurrency(difference)}</span>
          </span>
        </>
      ) : isEmpty ? (
        <>
          <StatusBadge
            tone="blue"
            icon={<Info className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            En Captura
          </StatusBadge>
          <span className="text-[11px] text-slate-600 font-mono tabular-nums truncate">
            Sumas Iguales: Cargos $0.00 • Abonos $0.00
          </span>
        </>
      ) : (
        <>
          <StatusBadge
            tone="amber"
            icon={<AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />}
            className="font-mono tabular-nums"
          >
            Descuadre {formatCurrency(Math.abs(difference))} ({difference > 0 ? 'Falta Haber' : 'Falta Debe'})
          </StatusBadge>
          <span className="text-[11px] text-slate-600 font-mono tabular-nums truncate">
            Pulsa <Kbd className="bg-white!">=</Kbd> para cuadrar
          </span>
        </>
      )}
      {missingAccountCount > 0 && (
        <StatusBadge
          tone="amber"
          icon={<AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />}
          className="font-mono tabular-nums"
        >
          {missingAccountCount}{' '}
          {missingAccountCount === 1 ? 'renglón con importe sin cuenta' : 'renglones con importe sin cuenta'}
        </StatusBadge>
      )}
    </div>
  );
}
