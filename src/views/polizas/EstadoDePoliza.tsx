import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { Poliza } from '../../shared/types';

export function aprobacionHistorica(pol: Poliza) {
  return pol.origin === 'ADD_AUTO' && (pol.reviewStatus ?? 'APROBADA') === 'APROBADA' &&
    (!pol.approvedBy?.trim() || !pol.approvedAt) && !pol.systemJobKey?.startsWith('LIBRECARGA:');
}

export function RevisionPoliza({ pol }: { pol: Poliza }) {
  if (pol.reviewStatus === 'BORRADOR') return <StatusBadge tone="amber">Borrador</StatusBadge>;
  if (pol.reviewStatus === 'REVISADA') return <StatusBadge tone="blue">Revisada</StatusBadge>;
  if (aprobacionHistorica(pol)) return <StatusBadge tone="amber">Aprobación histórica</StatusBadge>;
  return <StatusBadge tone="emerald">Aprobada{pol.origin === 'ADD_AUTO' && pol.approvedBy?.trim() &&
    pol.approvedAt && ' · Con responsable y fecha'}</StatusBadge>;
}

export function CuadrePoliza({ pol }: { pol: Poliza }) {
  const pending = pol.movements.filter(m => m.accountCode === '999-99-999').length;
  return <>
    {pending > 0 && <StatusBadge tone="amber" className="text-xs! font-semibold!"
      icon={<AlertTriangle className="size-3.5" aria-hidden="true" />}>
      {pending} de {pol.movements.length} partidas por clasificar
    </StatusBadge>}
    {pol.isBalanced ? (
      pending > 0 ? <span className="text-xs text-slate-600">Sumas iguales</span> :
        <StatusBadge tone="emerald" icon={<CheckCircle2 className="size-3.5" aria-hidden="true" />}>Cuadrada</StatusBadge>
    ) : (
      <StatusBadge tone="red" icon={<AlertTriangle className="size-3.5" aria-hidden="true" />}
        className="font-mono tabular-nums">
        Descuadrada ({formatCurrency(Math.abs(pol.totalCargos - pol.totalAbonos))})
      </StatusBadge>
    )}
  </>;
}
