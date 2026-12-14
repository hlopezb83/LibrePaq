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
  modoEjecucion?: SatDownloadRequestRecord['modoEjecucion'];
}) {
  const { satRequests, fechaInicial, fechaFinal, tipoSolicitud, dismissedErrorId, modoEjecucion } = params;
  const matching = satRequests
    .filter((r) =>
      r.fechaInicial === fechaInicial &&
      r.fechaFinal === fechaFinal &&
      (tipoSolicitud === 'AMBOS' || r.tipoSolicitud === tipoSolicitud) &&
      (!modoEjecucion || r.modoEjecucion === modoEjecucion)
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  // Cada sentido se actualiza por separado. Un reintento sustituye el resultado anterior
  // sin duplicar el conteo ni ocultar un fallo del otro sentido.
  const latest: SatDownloadRequestRecord[] = [];
  for (const request of matching) {
    if (!latest.some((item) => item.tipoSolicitud === request.tipoSolicitud)) latest.push(request);
    if (latest.length === 2) break;
  }
  const completed = latest.filter((r) => r.estadoSolicitud === 'TERMINADA');
  const periodDownloadedCount = completed.reduce((sum, r) => sum + r.cfdisDescargados, 0);
  const pendingRequests = matching.filter((r) =>
    r.estadoSolicitud === 'ACEPTADA' || r.estadoSolicitud === 'EN_PROCESO'
  );
  const relevantError = latest.find((r) =>
    r.id !== dismissedErrorId &&
    (r.estadoSolicitud === 'ERROR' || r.estadoSolicitud === 'PARCIAL' || r.estadoSolicitud === 'ERROR_LIMITE')
  );

  return {
    periodDownloadedCount,
    latestCompleted: completed[0],
    totalDownloaded: periodDownloadedCount,
    pendingRequests,
    activePendingInPeriod: pendingRequests[0],
    existingCompletedInPeriod: completed[0],
    relevantError
  };
}
