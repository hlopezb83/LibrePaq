import { pendingRequestsFrom } from './query-rows.ts';
import { notifySatDownloadCompleted } from '../_shared/sat-email-notifier.ts';
import {
  buildSatVerificaDescargaSoapXml,
  computeSatRetryState,
  fetchSatWithRetry
} from './crypto-helpers.ts';
import { ingestSatPackage } from './package-ingest.ts';
import {
  getSatAuthToken,
  resolveCompanyFielCredentials,
  type SatRequestPayload,
  type SupabaseClient
} from './sat-client.ts';
import {
  parseSatVerificaXmlResponse,
  resolvePackageOutcomeState,
  type CronSweepServiceResult,
  type PendingSatRequestRow,
  type RetryUpdateState,
  type SatEstadoSolicitud,
  type VerificaDescargaServiceResult,
  type VerificaItemResultDto
} from './verifica-outcome.ts';

export type { CronSweepServiceResult, VerificaDescargaServiceResult, VerificaItemResultDto };

async function markRetryableFailure(
  supabase: SupabaseClient,
  reqItem: PendingSatRequestRow,
  lastError: string
): Promise<void> {
  const retryState = computeSatRetryState({
    currentRetryCount: Number(reqItem.retry_count) || 0,
    lastError
  });
  await supabase
    .from('sat_download_requests')
    .update({
      estado_solicitud: retryState.exhausted ? 'ERROR' : 'EN_PROCESO',
      retry_count: retryState.retry_count,
      next_retry_at: retryState.next_retry_at,
      last_error: retryState.last_error,
      sync_locked_until: null
    })
    .eq('id', reqItem.id);
}

export async function verifySatDownloads(
  supabase: SupabaseClient,
  payload: SatRequestPayload,
  options?: { ignoreBackoff?: boolean }
): Promise<VerificaDescargaServiceResult> {
  const ignoreBackoff = options?.ignoreBackoff ?? true;
  const { cerBase64, privateKeyPem, companyRfc, rfcMismatch, decryptionError } = await resolveCompanyFielCredentials(
    supabase,
    payload.companyId,
    payload.companyRfc || ''
  );

  if (rfcMismatch) {
    return {
      ok: false,
      status: 400,
      error: 'La e.firma almacenada no corresponde al RFC de la empresa. Vuelve a registrar la e.firma correcta.'
    };
  }
  if (decryptionError) {
    return { ok: false, status: 400, code: 'FIEL_REAUTH_REQUIRED', error: decryptionError };
  }
  if (!privateKeyPem || !cerBase64) {
    return { ok: false, status: 400, error: 'Credenciales e.firma no encontradas para verificar.' };
  }

  let pendingRequests: PendingSatRequestRow[] = [];
  const { data: claimedReqs, error: claimErr } = await supabase.rpc('claim_sat_download_requests_atomic', {
    p_company_id: payload.companyId,
    p_limit: 10,
    p_ignore_backoff: ignoreBackoff
  });
  if (!claimErr && Array.isArray(claimedReqs)) {
    pendingRequests = pendingRequestsFrom(claimedReqs);
  } else {
    const isMissingRpc =
      claimErr?.code === 'PGRST202' || claimErr?.code === '42883' || /42883|PGRST202/i.test(claimErr?.message || '');
    if (!isMissingRpc) {
      return { ok: false, status: 500, error: claimErr?.message || 'Error al reclamar solicitudes pendientes del SAT.' };
    }
    const { data: reqs, error: pendingError } = await supabase
      .from('sat_download_requests')
      .select('id, id_solicitud_sat, tipo_solicitud, fecha_inicial, fecha_final, cfdis_descargados, retry_count, completed_package_ids, backoff_minutes')
      .eq('company_id', payload.companyId)
      .in('estado_solicitud', ['ACEPTADA', 'EN_PROCESO'])
      .order('created_at', { ascending: false })
      .limit(10);
    if (pendingError) return { ok: false, status: 500, error: 'No se pudieron consultar las solicitudes pendientes.' };
    pendingRequests = pendingRequestsFrom(reqs);
  }

  if (pendingRequests.length === 0) {
    return { ok: true, status: 200, message: 'No hay solicitudes pendientes por verificar.', updatedCount: 0 };
  }

  let rawToken: string;
  try {
    rawToken = await getSatAuthToken(cerBase64, privateKeyPem);
  } catch (authErr) {
    console.warn('[SAT SOAP Verify Auth Error]', authErr);
    const pendingIds = pendingRequests.map((r) => r.id);
    if (pendingIds.length > 0) {
      await supabase.from('sat_download_requests').update({ sync_locked_until: null }).in('id', pendingIds);
    }
    const errDetail = authErr instanceof Error ? authErr.message : 'Error al autenticar con el SAT';
    return { ok: false, status: 502, error: `Error al autenticar con el SAT: ${errDetail}` };
  }
  let authHeader = rawToken.startsWith('WRAP') ? rawToken : `WRAP access_token="${rawToken}"`;
  let refreshedToken = false;
  const results: VerificaItemResultDto[] = [];

  for (const reqItem of pendingRequests) {
    try {
      const callVerifica = async (tokenHeader: string) => {
        const { soapXml: verXml } = buildSatVerificaDescargaSoapXml({
          rfcSolicitante: companyRfc,
          idSolicitudSat: reqItem.id_solicitud_sat,
          certificateBase64: cerBase64,
          privateKeyPem
        });
        return await fetchSatWithRetry(
          'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/VerificaSolicitudDescargaService.svc',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'text/xml;charset=UTF-8',
              SOAPAction: 'http://DescargaMasivaTerceros.sat.gob.mx/IVerificaSolicitudDescargaService/VerificaSolicitudDescarga',
              Authorization: tokenHeader
            },
            body: verXml,
            signal: AbortSignal.timeout(10000)
          }
        );
      };

      let verRes = await callVerifica(authHeader);
      if (!verRes.ok) {
        await markRetryableFailure(supabase, reqItem, `HTTP ${verRes.status} al verificar solicitud SAT`);
        continue;
      }

      let parsedVer = parseSatVerificaXmlResponse(await verRes.text());
      if (!parsedVer.faultDetected && parsedVer.estadoSol === '0' && !refreshedToken) {
        try {
          const nextRawToken = await getSatAuthToken(cerBase64, privateKeyPem);
          authHeader = nextRawToken.startsWith('WRAP') ? nextRawToken : `WRAP access_token="${nextRawToken}"`;
          refreshedToken = true;
          verRes = await callVerifica(authHeader);
          if (verRes.ok) parsedVer = parseSatVerificaXmlResponse(await verRes.text());
        } catch {
          // Mantener EN_PROCESO si falla renovación temporal
        }
      }

      if (parsedVer.faultDetected) {
        const faultCodeLabel = parsedVer.faultCode ? ` (${parsedVer.faultCode})` : '';
        await markRetryableFailure(supabase, reqItem, `SAT SOAP Fault${faultCodeLabel}`);
        continue;
      }

      const { estadoSol, numCfdis, codEstatus, codigoEstadoSol, satMsg } = parsedVer;
      let nuevoEstado: SatEstadoSolicitud = 'EN_PROCESO';
      let nuevoMensaje = `SAT Estado ${estadoSol}: Solicitud en proceso. El SAT está preparando los paquetes.`;
      let totalIngested = 0;
      let truncatedAtLimitAny = false;
      let hadAnyPackageError = false;
      const completedPackages = new Set<string>(
        Array.isArray(reqItem.completed_package_ids) ? reqItem.completed_package_ids : []
      );
      let retryUpdate: RetryUpdateState = {
        retry_count: Number(reqItem.retry_count) || 0,
        next_retry_at: null,
        last_error: null
      };

      if (estadoSol === '3') {
        if (numCfdis === 0) {
          nuevoEstado = 'TERMINADA';
          nuevoMensaje = 'SAT 5000: Solicitud completada por el SAT (0 comprobantes en el periodo).';
          retryUpdate = { retry_count: 0, next_retry_at: null, last_error: null };
        } else {
          const idsPaquetes = parsedVer.idsPaquetes.length > 0
            ? parsedVer.idsPaquetes
            : [`${reqItem.id_solicitud_sat}_01`];
          let skippedDuplicatesTotal = 0;
          let skippedLockedTotal = 0;
          let skippedQuotaTotal = 0;
          let totalParsedAll = 0;
          let downloadedAnyNonEmptyZip = false;

          for (const idPaq of idsPaquetes) {
            if (completedPackages.has(idPaq)) continue;
            try {
              const pkgRes = await ingestSatPackage({
                supabase, companyId: payload.companyId, companyRfc,
                idPaq, cerBase64, privateKeyPem, authHeader
              });
              totalIngested += pkgRes.insertedCount;
              skippedDuplicatesTotal += pkgRes.skippedDuplicates;
              totalParsedAll += pkgRes.totalParsed;
              if (pkgRes.downloadedZip) downloadedAnyNonEmptyZip = true;
              if (pkgRes.hadInsertErrors) hadAnyPackageError = true;
              if (pkgRes.truncatedAtLimit) truncatedAtLimitAny = true;
              skippedLockedTotal += pkgRes.skippedLocked ?? 0;
              skippedQuotaTotal += pkgRes.skippedQuota ?? 0;
              if (!pkgRes.hadInsertErrors && pkgRes.totalParsed > 0) {
                completedPackages.add(idPaq);
                if (idsPaquetes.length > 1) {
                  await supabase
                    .from('sat_download_requests')
                    .update({ completed_package_ids: Array.from(completedPackages) })
                    .eq('id', reqItem.id);
                }
              }
            } catch (paqErr) {
              hadAnyPackageError = true;
              console.warn('[Error descargando paquete SAT]', idPaq, paqErr);
            }
          }

          const resolved = resolvePackageOutcomeState({
            currentRetryCount: Number(reqItem.retry_count) || 0,
            numCfdis, codigoEstadoSol, totalIngested,
            skippedDuplicatesTotal, skippedLockedTotal, skippedQuotaTotal,
            totalParsedAll, downloadedAnyNonEmptyZip, hadAnyPackageError,
            truncatedAtLimitAny, allPackagesCompleted: completedPackages.size === idsPaquetes.length
          });
          nuevoEstado = resolved.nuevoEstado;
          nuevoMensaje = resolved.nuevoMensaje;
          retryUpdate = resolved.retryUpdate;
        }
      } else if (estadoSol === '0') {
        const retryState = computeSatRetryState({
          currentRetryCount: Number(reqItem.retry_count) || 0,
          lastError: `SAT EstadoSolicitud 0 (${codigoEstadoSol})`
        });
        retryUpdate = { retry_count: retryState.retry_count, next_retry_at: retryState.next_retry_at, last_error: retryState.last_error };
        nuevoEstado = retryState.exhausted ? 'ERROR' : 'EN_PROCESO';
        nuevoMensaje = `SAT ${codigoEstadoSol}: Token de sesión expirado ante el SAT (EstadoSolicitud 0). Vuelve a verificar para reintentar sin perder tu solicitud.`;
      } else if (['4', '5', '6'].includes(estadoSol) || codEstatus === '5004' || codigoEstadoSol === '5004') {
        nuevoEstado = 'ERROR';
        retryUpdate = { retry_count: 0, next_retry_at: null, last_error: satMsg || `SAT ${codigoEstadoSol || estadoSol}` };
        nuevoMensaje = satMsg
          ? `SAT ${codigoEstadoSol}: ${satMsg}`
          : `SAT: Solicitud no encontrada, rechazada o vencida en servidores del SAT (Código ${codigoEstadoSol || estadoSol}).`;
      }

      const backoffSteps = [2, 5, 10, 20, 30];
      const currentBackoff = Number(reqItem.backoff_minutes) || 0;
      const nextBackoffMinutes = backoffSteps.find((m) => m > currentBackoff) ?? 30;
      if (nuevoEstado === 'EN_PROCESO' && !retryUpdate.next_retry_at) {
        retryUpdate.next_retry_at = new Date(Date.now() + nextBackoffMinutes * 60_000).toISOString();
      }

      const accumulatedCfdis = (Number(reqItem.cfdis_descargados) || 0) + totalIngested;
      await supabase
        .from('sat_download_requests')
        .update({
          estado_solicitud: nuevoEstado,
          codigo_estado_sat: codigoEstadoSol,
          mensaje_sat: nuevoMensaje,
          cfdis_descargados: accumulatedCfdis,
          completed_package_ids: Array.from(completedPackages),
          retry_count: retryUpdate.retry_count,
          next_retry_at: retryUpdate.next_retry_at,
          backoff_minutes: nuevoEstado === 'EN_PROCESO' ? nextBackoffMinutes : (reqItem.backoff_minutes ?? 2),
          last_attempt_at: new Date().toISOString(),
          last_error: retryUpdate.last_error,
          sync_locked_until: null
        })
        .eq('id', reqItem.id);

      if ((nuevoEstado === 'TERMINADA' || nuevoEstado === 'PARCIAL') && accumulatedCfdis > 0) {
        const notifier = {
          auth: supabase.auth,
          from: (table: string) => ({
            select: (cols: string) => supabase.from(table).select(cols),
            update: (values: Record<string, unknown>) => supabase.from(table).update(values),
          }),
        };
        await notifySatDownloadCompleted(notifier, {
          requestId: reqItem.id,
          companyId: payload.companyId,
          tipoSolicitud: reqItem.tipo_solicitud,
          fechaInicial: reqItem.fecha_inicial,
          fechaFinal: reqItem.fecha_final,
          estadoSolicitud: nuevoEstado,
          cfdisDescargados: accumulatedCfdis,
          mensajeSat: nuevoMensaje
        });
      }

      results.push({
        id: reqItem.id,
        idSolicitudSat: reqItem.id_solicitud_sat,
        estadoSolicitud: nuevoEstado,
        estadoSat: estadoSol,
        codigoEstadoSat: codigoEstadoSol,
        mensajeSat: nuevoMensaje,
        numeroCfdis: totalIngested,
        totalAcumuladoCfdis: accumulatedCfdis,
        truncatedAtLimit: truncatedAtLimitAny,
        hadPartialErrors: hadAnyPackageError
      });
    } catch (itemErr) {
      console.warn('[Verifica item error]', itemErr);
      await supabase.from('sat_download_requests').update({ sync_locked_until: null }).eq('id', reqItem.id);
    }
  }

  return {
    ok: true,
    status: 200,
    message: `Verificación completada para ${results.length} solicitudes del SAT.`,
    results
  };
}
