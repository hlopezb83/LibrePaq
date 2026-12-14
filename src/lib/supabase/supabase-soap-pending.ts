import { supabase } from '../supabase';
import { extractSoapEdgeErrorMessage } from './supabase-soap-errors';

export const pendingRequests = {
  async verifyPendingSatRequests(companyId: string): Promise<{
    ok: boolean;
    updatedCount: number;
    downloadedCount: number;
    rejectedCount?: number;
    pendingCount?: number;
    message: string;
    details?: string;
  }> {
    if (!supabase) {
      return { ok: false, updatedCount: 0, downloadedCount: 0, message: 'Supabase no conectado' };
    }
    try {
      const { data, error } = await supabase.functions.invoke<{
        ok: boolean;
        message?: string;
        results?: Array<{
          id?: string;
          estadoSolicitud: string;
          numeroCfdis?: number;
          estadoSat?: string;
          codigoEstadoSat?: string;
          mensajeSat?: string;
          truncatedAtLimit?: boolean;
        }>;
      }>('sat-soap-sync', {
        body: {
          action: 'verifica-descarga',
          companyId
        }
      });

      if (error) {
        const realErrMsg = await extractSoapEdgeErrorMessage(error);
        return {
          ok: false,
          updatedCount: 0,
          downloadedCount: 0,
          rejectedCount: 0,
          pendingCount: 0,
          message: `Fallo al verificar con SAT Cloud: ${realErrMsg}`
        };
      }

      if (data?.ok) {
        for (const r of data.results || []) {
          const isSat5004 = r.codigoEstadoSat === '5004';
          const nextStatus = r.estadoSat === '0'
            ? 'EN_PROCESO'
            : isSat5004
              ? 'TERMINADA'
              : (r.estadoSat === '4' || r.estadoSat === '5' || r.estadoSat === '6')
                ? 'ERROR'
                : null;
          if (!nextStatus) continue;
          r.estadoSolicitud = nextStatus;
          const resolvedSatCode = r.codigoEstadoSat || r.estadoSat;
          const resolvedMsg = isSat5004
            ? (r.mensajeSat || 'SAT 5004: El SAT confirmó 0 comprobantes en el rango solicitado.')
            : (r.mensajeSat || (nextStatus === 'EN_PROCESO'
                ? `SAT ${resolvedSatCode}: Token de sesión inválido o expirado ante el SAT (EstadoSolicitud 0). Reintenta la verificación con tu e.firma.`
                : `SAT ${resolvedSatCode}: Solicitud rechazada, con error o vencida en servidores del SAT.`));
          r.mensajeSat = resolvedMsg;
          if (r.id) {
            await supabase
              .from('sat_download_requests')
              .update({
                estado_solicitud: nextStatus,
                codigo_estado_sat: resolvedSatCode,
                mensaje_sat: resolvedMsg,
                ...(isSat5004 ? { last_error: null } : {})
              })
              .eq('id', r.id);
          }
        }
        const finished = (data.results || []).filter(
          (r) => r.estadoSolicitud === 'TERMINADA' || r.estadoSolicitud === 'PARCIAL'
        );
        const partialCount = (data.results || []).filter(
          (r) => r.estadoSolicitud === 'PARCIAL' || r.estadoSolicitud === 'ERROR_LIMITE' || r.truncatedAtLimit
        ).length;
        const rejected = (data.results || []).filter((r) => r.estadoSolicitud === 'ERROR');
        const pending = (data.results || []).filter(
          (r) => r.estadoSolicitud === 'ACEPTADA' || r.estadoSolicitud === 'EN_PROCESO'
        );
        const numTotal = finished.reduce((acc, r) => acc + (r.numeroCfdis || 0), 0);

        return {
          ok: true,
          updatedCount: data.results?.length ?? 0,
          downloadedCount: numTotal,
          rejectedCount: rejected.length,
          pendingCount: pending.length,
          message:
            partialCount > 0
              ? `Descarga parcial: ${numTotal} comprobante(s) integrados, pero se alcanzó el límite de XML/tamaño por paquete. Divide el periodo para obtener el resto.`
              : numTotal > 0
              ? `¡Sincronización completada! ${numTotal} comprobante(s) descargados del SAT.`
              : rejected.length > 0
              ? data.results?.find((r) => r.estadoSolicitud === 'ERROR')?.mensajeSat ||
                'El SAT reportó solicitud rechazada o con error.'
              : pending.length > 0
              ? 'El SAT sigue preparando y empaquetando tus facturas en sus servidores.'
              : finished.length > 0
              ? 'Verificación completada: el SAT confirmó 0 comprobantes en el rango solicitado.'
              : data.message || `Verificación completada para ${companyId}`
        };
      }
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err || 'Error de red');
      return {
        ok: false,
        updatedCount: 0,
        downloadedCount: 0,
        rejectedCount: 0,
        pendingCount: 0,
        message: `Error de conexión con servicio SAT: ${errorMsg}`
      };
    }

    const { data: reqs } = await supabase
      .from('sat_download_requests')
      .select('id, estado_solicitud, cfdis_descargados, mensaje_sat')
      .eq('company_id', companyId);

    const term = (reqs || []).filter((r) => r.estado_solicitud === 'TERMINADA');
    const rej = (reqs || []).filter((r) => r.estado_solicitud === 'ERROR');
    const pend = (reqs || []).filter(
      (r) => r.estado_solicitud === 'ACEPTADA' || r.estado_solicitud === 'EN_PROCESO'
    );
    const numTotal = term.reduce((acc, r) => acc + (r.cfdis_descargados || 0), 0);

    return {
      ok: true,
      updatedCount: term.length,
      downloadedCount: numTotal,
      rejectedCount: rej.length,
      pendingCount: pend.length,
      message:
        numTotal > 0
          ? `¡Sincronización completada! ${numTotal} comprobante(s) en Bóveda.`
          : rej.length > 0
          ? 'El SAT reportó solicitud rechazada (Código 5).'
          : pend.length > 0
          ? 'El SAT sigue empaquetando tus comprobantes.'
          : 'Estatus consultado con éxito en la base de datos'
    };
  }
};
