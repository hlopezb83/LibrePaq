import { AlertTriangle, ArrowRight, FileCode2, KeyRound, Landmark, Lock, LockOpen, ShieldAlert } from 'lucide-react';
import { c112, c166, c98 } from '../../components/ui/cls';
import { Button, StatusBadge } from '../../components/ui';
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

export interface DespachoMonitorProps {
  rows: DespachoClientHealthRow[];
  activeCompanyId: string;
  onSelectCompany: (companyId: string, companyName: string, rfc: string) => void;
  onDrillDown: (row: DespachoClientHealthRow, target: 'ADD' | 'DIA17' | 'EFIRMA') => void;
  renderOverallPill: (status: DespachoClientHealthRow['overallTrafficLight']) => React.ReactNode;
  renderFielBadge: (status: FielTrafficLightStatus, daysRemaining: number | null) => React.ReactNode;
}

export function retencionesDia17(row: DespachoClientHealthRow) {
  return (row.isrRetenidoPorPagar ?? 0) + (row.ivaRetenidoPorPagar ?? 0);
}

export function PeriodoDespacho({ row }: { row: DespachoClientHealthRow }) {
  return (
    <>
      <span className={c112}>
        P{String(row.periodo).padStart(2, '0')}/{row.ejercicio}
      </span>
      {row.periodLockStatus === 'BLOQUEADO_SAT' ? (
        <StatusBadge tone="amber" shape="tag" icon={<Lock className="w-3 h-3" aria-hidden="true" />}>
          Bloqueado SAT
        </StatusBadge>
      ) : (
        <StatusBadge tone="emerald" shape="tag" icon={<LockOpen className="w-3 h-3" aria-hidden="true" />}>
          Abierto
        </StatusBadge>
      )}
    </>
  );
}

type AccionesProps = Pick<DespachoMonitorProps, 'onDrillDown' | 'onSelectCompany'> & {
  row: DespachoClientHealthRow;
  isActive: boolean;
  mobile?: boolean;
};

export function AccionesDespacho({ row, isActive, mobile, onDrillDown, onSelectCompany }: AccionesProps) {
  const compact = 'px-1.5! py-1! text-[11px]!';
  const actions = [
    { target: 'ADD', label: 'CFDIs', title: 'Ir a CFDIs ADD de', Icon: FileCode2, color: c166 },
    { target: 'DIA17', label: mobile ? 'Bancos / Día 17' : 'Día 17', title: 'Ir a Bancos / Día 17 de', Icon: Landmark, color: c98 },
    { target: 'EFIRMA', label: 'e.firma', title: 'Configurar e.firma de', Icon: KeyRound, color: 'w-3 h-3 text-amber-700' },
  ] as const;
  const highlight = 'bg-blue-50 hover:bg-blue-100 text-blue-800 border-blue-200 font-bold';
  return (
    <>
      {actions.map(({ target, label, title, Icon, color }) => (
        <Button
          key={target}
          size="sm"
          variant="secondary"
          onClick={() => onDrillDown(row, target)}
          title={mobile ? undefined : `${title} ${row.companyName}`}
          leftIcon={<Icon className={color} aria-hidden="true" />}
          className={mobile ? undefined : compact}
        >
          {label}
        </Button>
      ))}
      <Button
        size="sm"
        variant="secondary"
        disabled={!mobile && isActive}
        onClick={() => onSelectCompany(row.companyId, row.companyName, row.rfc)}
        rightIcon={mobile || !isActive ? <ArrowRight className="w-3 h-3" aria-hidden="true" /> : undefined}
        className={mobile ? `ml-auto ${highlight}` : `${highlight} ${compact}`}
      >
        {isActive ? 'En uso' : 'Abrir'}
      </Button>
    </>
  );
}
