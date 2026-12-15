export interface SatVerificationItem {
  id?: string;
  tipoSolicitud?: string | null;
  estadoSolicitud: string;
  numeroCfdis?: number;
  estadoSat?: string;
  codigoEstadoSat?: string;
  mensajeSat?: string;
  truncatedAtLimit?: boolean;
  hadPartialErrors?: boolean;
}

export function describeSatResult(r: SatVerificationItem) {
  switch (r.estadoSolicitud) {
    case 'TERMINADA':
      if (r.numeroCfdis) return `${r.numeroCfdis} comprobante(s) nuevos en la Bóveda.`;
      if (r.codigoEstadoSat === '5004') return 'El SAT confirmó 0 comprobantes en el rango solicitado.';
      return /exist|ya (est|se enc)/i.test(r.mensajeSat ?? '')
        ? r.mensajeSat!
        : 'No se descargaron comprobantes nuevos.';
    case 'ACEPTADA':
    case 'EN_PROCESO':
      if (r.hadPartialErrors) return 'No se pudo verificar toda la descarga. Se volverá a intentar.';
      return 'El SAT sigue preparando la descarga.';
    case 'PARCIAL':
    case 'ERROR_LIMITE':
      return r.mensajeSat || 'Descarga incompleta. Revisa el historial de solicitudes.';
    default:
      return r.mensajeSat || 'El SAT reportó una solicitud rechazada o con error.';
  }
}

export function summarizeSatVerification(items: SatVerificationItem[], fallback?: string) {
  const finished = items.filter(r => r.estadoSolicitud === 'TERMINADA' || r.estadoSolicitud === 'PARCIAL');
  const partialCount = items.filter(r => r.estadoSolicitud === 'PARCIAL' || r.estadoSolicitud === 'ERROR_LIMITE' || r.truncatedAtLimit).length;
  const rejectedCount = items.filter(r => r.estadoSolicitud === 'ERROR').length;
  const pendingCount = items.filter(r => r.estadoSolicitud === 'ACEPTADA' || r.estadoSolicitud === 'EN_PROCESO').length;
  const downloadedCount = finished.reduce((sum, r) => sum + (r.numeroCfdis || 0), 0);
  const mixed = (finished.length > 0 && (rejectedCount + pendingCount) > 0) || (pendingCount > 0 && rejectedCount > 0);
  const details = items.map(r => {
    const label = r.tipoSolicitud === 'EMITIDOS' ? 'Emitidas' : r.tipoSolicitud === 'RECIBIDOS' ? 'Recibidas' : '';
    return [label, describeSatResult(r)].filter(Boolean).join(' · ');
  }).join(' ');
  const message = partialCount || mixed
    ? `Descarga parcial. ${downloadedCount} comprobante(s) integrados. ${details}`
    : details || fallback || 'Sin solicitudes pendientes.';
  return { updatedCount: items.length, downloadedCount, partialCount, rejectedCount, pendingCount, message };
}
