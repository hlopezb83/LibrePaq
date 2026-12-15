import { summarizeSatVerification, type SatVerificationItem } from '../../shared/sat-download-feedback';
import { supabase } from '../supabase';
import { extractSoapEdgeErrorMessage } from './supabase-soap-errors';

export const pendingRequests = {
  async verifyPendingSatRequests(companyId: string): Promise<{
    ok: boolean;
    updatedCount: number;
    downloadedCount: number;
    rejectedCount?: number;
    partialCount?: number;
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
        results?: SatVerificationItem[];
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
          // Solo corregir respuestas contradictorias de versiones anteriores del servicio.
          const previous = r.estadoSolicitud;
          if (previous === 'ERROR' && !isSat5004) continue;
          const nextStatus = isSat5004
            ? 'TERMINADA'
            : r.estadoSat === '0'
              ? 'EN_PROCESO'
              : ['4', '5', '6'].includes(r.estadoSat || '') ? 'ERROR' : null;
          if (!nextStatus || nextStatus === previous) continue;
          r.estadoSolicitud = nextStatus;
          const resolvedSatCode = r.codigoEstadoSat || r.estadoSat;
          const resolvedMsg = isSat5004
            ? (r.mensajeSat || 'SAT 5004: El SAT confirmó 0 comprobantes en el rango solicitado.')
            : (r.mensajeSat || (nextStatus === 'EN_PROCESO'
                ? `SAT ${resolvedSatCode}: Token de sesión inválido o expirado ante el SAT (EstadoSolicitud 0). Reintenta la verificación con tu e.firma.`
                : `SAT ${resolvedSatCode}: Solicitud rechazada, con error o vencida en servidores del SAT.`));
          r.mensajeSat = resolvedMsg;
          if (r.id) {
            const { error: updateError, count } = await supabase
              .from('sat_download_requests')
              .update({
                estado_solicitud: nextStatus,
                codigo_estado_sat: resolvedSatCode,
                mensaje_sat: resolvedMsg,
                ...(isSat5004 ? { last_error: null } : {})
              }, { count: 'exact' })
              .eq('id', r.id)
              .eq('company_id', companyId)
              .eq('estado_solicitud', previous);
            if (updateError || count === 0) throw new Error('No se pudo confirmar el estado de la solicitud. Actualiza el historial.');
          }
        }
        return { ok: true, ...summarizeSatVerification(data.results ?? [], data.message) };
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
      ok: false,
      updatedCount: 0,
      downloadedCount: numTotal,
      rejectedCount: rej.length,
      pendingCount: pend.length,
      message: 'No se pudo confirmar la verificación ante el SAT. Revisa el historial e intenta de nuevo.'
    };
  }
};
