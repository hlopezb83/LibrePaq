import { ArrowDownLeft, ArrowUpRight, Sparkles } from 'lucide-react';
import type { SatDownloadRequestRecord } from '../../../shared/types';

export const SAT_TIPO_SOLICITUD_OPTS = [
  {
    id: 'RECIBIDOS',
    label: 'Facturas de Gastos',
    desc: 'Emitidas por proveedores a tu empresa (Recibidas)',
    icon: ArrowDownLeft,
    activeBorder: 'border-blue-600 ring-2 ring-blue-500/30 bg-blue-50/80',
    iconColor: 'text-blue-600',
    dotColor: 'bg-blue-600'
  },
  {
    id: 'EMITIDOS',
    label: 'Facturas de Ingresos',
    desc: 'Emitidas por tu empresa a clientes y nóminas',
    icon: ArrowUpRight,
    activeBorder: 'border-blue-600 ring-2 ring-blue-500/30 bg-blue-50/80',
    iconColor: 'text-emerald-600',
    dotColor: 'bg-blue-600'
  },
  {
    id: 'AMBOS',
    label: 'Ambas (Gastos e Ingresos)',
    desc: 'Sincroniza compras y ventas en una sola consulta',
    icon: Sparkles,
    activeBorder: 'border-indigo-600 ring-2 ring-indigo-500/30 bg-indigo-50/90',
    iconColor: 'text-indigo-600',
    dotColor: 'bg-indigo-600'
  }
] as const;

export function summarizeSatRequestsForRange(params: {
  satRequests: SatDownloadRequestRecord[];
  fechaInicial: string;
  fechaFinal: string;
  tipoSolicitud: 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS';
  dismissedErrorId: string | null;
}) {
  const { satRequests, fechaInicial, fechaFinal, tipoSolicitud, dismissedErrorId } = params;
  const completedRequests = satRequests.filter((r) => r.estadoSolicitud === 'TERMINADA');
  const periodCompletedRequests = completedRequests.filter(
    (r) => r.fechaInicial === fechaInicial && r.fechaFinal === fechaFinal
  );
  const periodHasCompleted = periodCompletedRequests.length > 0;
  const periodDownloadedCount = periodCompletedRequests.reduce(
    (acc, r) => acc + (r.cfdisDescargados || 0),
    0
  );
  const latestCompleted =
    periodCompletedRequests[0] ||
    satRequests.find(
      (r) =>
        r.estadoSolicitud === 'TERMINADA' &&
        r.fechaInicial === fechaInicial &&
        r.fechaFinal === fechaFinal
    );
  const totalDownloaded =
    periodDownloadedCount > 0
      ? periodDownloadedCount
      : completedRequests.reduce((acc, r) => acc + (r.cfdisDescargados || 0), 0);
  const pendingRequests = satRequests.filter(
    (r) => r.estadoSolicitud === 'ACEPTADA' || r.estadoSolicitud === 'EN_PROCESO'
  );
  const matchesRangeAndType = (r: SatDownloadRequestRecord) =>
    r.fechaInicial === fechaInicial &&
    r.fechaFinal === fechaFinal &&
    (tipoSolicitud === 'AMBOS' || r.tipoSolicitud === tipoSolicitud);

  const activePendingInPeriod = pendingRequests.find(matchesRangeAndType);
  const existingCompletedInPeriod = completedRequests.find(matchesRangeAndType);
  const relevantError = satRequests.find(
    (r) =>
      (r.estadoSolicitud === 'ERROR' ||
        r.estadoSolicitud === 'PARCIAL' ||
        r.estadoSolicitud === 'ERROR_LIMITE') &&
      r.id !== dismissedErrorId &&
      r.fechaInicial === fechaInicial &&
      r.fechaFinal === fechaFinal &&
      (!periodHasCompleted ||
        r.estadoSolicitud === 'PARCIAL' ||
        r.estadoSolicitud === 'ERROR_LIMITE')
  );

  return {
    periodDownloadedCount,
    latestCompleted,
    totalDownloaded,
    pendingRequests,
    activePendingInPeriod,
    existingCompletedInPeriod,
    relevantError
  };
}
