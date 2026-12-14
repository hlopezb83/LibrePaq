import { SAT_TIPO_SOLICITUD_OPTS } from './satSoapHelpers';

export function getSatTipoSolicitudLabel(tipo: 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS' | string, isRegimen605 = false): string {
  const clean = String(tipo || 'AMBOS').trim().toUpperCase();
  if (clean === 'EMITIDOS') return 'Emitidas (Ingresos)';
  if (clean === 'RECIBIDOS') return isRegimen605 ? 'Recibidos (Nómina y Deducciones)' : 'Recibidas (Gastos)';
  return isRegimen605 ? 'Recibidos (Nómina y Deducciones) y Emitidos' : 'Emitidas y Recibidas';
}

export function getSatTipoSolicitudOptions(isRegimen605 = false) {
  if (!isRegimen605) return SAT_TIPO_SOLICITUD_OPTS;
  return SAT_TIPO_SOLICITUD_OPTS.map((opt) =>
    opt.id === 'RECIBIDOS'
      ? {
          ...opt,
          label: 'Nómina y Deducciones',
          desc: 'Recibos de nómina (ingresos) y facturas de deducciones personales (Recibidos)'
        }
      : opt
  );
}

export function getSatDownloadButtonLabel(params: {
  isPending: boolean;
  hasCredentials: boolean;
  activePendingId?: string;
  tipoSolicitud: 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS';
  isRegimen605?: boolean;
}): string {
  if (params.isPending) return 'Descargando del SAT...';
  if (!params.hasCredentials) return 'Conecta tu e.firma primero';
  if (params.activePendingId) return `Solicitud en proceso (${params.activePendingId.slice(0, 8)}...)`;
  if (params.tipoSolicitud === 'AMBOS') return 'Descargar Emitidas y Recibidas';
  if (params.tipoSolicitud === 'EMITIDOS') return 'Descargar Emitidas (Ingresos)';
  return params.isRegimen605 ? 'Descargar Recibidos (Nómina y Deducciones)' : 'Descargar Recibidas (Gastos)';
}

export function getSatDownloadDesc(tipoDescarga: 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS', isRegimen605 = false): string {
  if (tipoDescarga === 'AMBOS') return isRegimen605 ? 'nómina, deducciones e ingresos' : 'gastos e ingresos';
  if (tipoDescarga === 'EMITIDOS') return 'emitidas (ingresos)';
  return isRegimen605 ? 'recibidos (nómina y deducciones)' : 'recibidas (gastos)';
}
