import { computeSatRetryState } from './crypto-helpers.ts';
import type { SupabaseClient } from './sat-client.ts';
import type { PendingSatRequestRow, VerificaItemResultDto } from './verifica-outcome.ts';

export async function markRetryableFailure(
  supabase: SupabaseClient,
  reqItem: PendingSatRequestRow,
  lastError: string
): Promise<VerificaItemResultDto> {
  const retryState = computeSatRetryState({
    currentRetryCount: Number(reqItem.retry_count) || 0,
    lastError
  });
  const estadoSolicitud = retryState.exhausted ? 'ERROR' : 'EN_PROCESO';
  const mensajeSat = retryState.exhausted ? 'No se pudo verificar la solicitud. Solicita el rango de nuevo.' : lastError;
  const { error, count } = await supabase
    .from('sat_download_requests')
    .update({
      estado_solicitud: estadoSolicitud,
      retry_count: retryState.retry_count,
      next_retry_at: retryState.next_retry_at,
      last_error: retryState.last_error,
      mensaje_sat: mensajeSat,
      last_attempt_at: new Date().toISOString(),
      sync_locked_until: null
    }, { count: 'exact' })
    .eq('id', reqItem.id);
  if (error || (count !== undefined && count !== 1)) throw new Error('No se pudo guardar el reintento SAT.');
  return {
    id: reqItem.id, idSolicitudSat: reqItem.id_solicitud_sat, tipoSolicitud: reqItem.tipo_solicitud,
    estadoSolicitud, estadoSat: '', codigoEstadoSat: '', mensajeSat, numeroCfdis: 0,
    totalAcumuladoCfdis: reqItem.cfdis_descargados ?? 0, truncatedAtLimit: false, hadPartialErrors: true
  };
}
