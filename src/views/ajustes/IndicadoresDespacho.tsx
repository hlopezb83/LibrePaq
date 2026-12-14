import { AlertTriangle, KeyRound, ShieldAlert } from 'lucide-react';
import { StatusBadge } from '../../components/ui';
import type { DespachoClientHealthRow, FielTrafficLightStatus } from '../../lib/despacho-monitor.types';

export function renderFielBadge(status: FielTrafficLightStatus, daysRemaining: number | null) {
  if (status === 'VIGENTE') {
    return (
      <StatusBadge tone="emerald" icon={<KeyRound className="w-3 h-3" aria-hidden="true" />}>
        Vigente ({daysRemaining}d)
      </StatusBadge>
    );
  }
  if (status === 'POR_VENCER') {
    return (
      <StatusBadge tone="amber" icon={<AlertTriangle className="w-3 h-3" aria-hidden="true" />}>
        Por vencer ({daysRemaining}d)
      </StatusBadge>
    );
  }
  if (status === 'VENCIDA') {
    return (
      <StatusBadge tone="red" icon={<ShieldAlert className="w-3 h-3" aria-hidden="true" />}>
        Vencida
      </StatusBadge>
    );
  }
  return <StatusBadge tone="slate">Sin FIEL</StatusBadge>;
}

export function renderOverallPill(status: DespachoClientHealthRow['overallTrafficLight']) {
  if (status === 'VERDE') {
    return <StatusBadge tone="emerald" dot>Al día</StatusBadge>;
  }
  if (status === 'AMARILLO') {
    return <StatusBadge tone="amber" dot>Pendientes</StatusBadge>;
  }
  return <StatusBadge tone="red" dot>Críticas</StatusBadge>;
}
