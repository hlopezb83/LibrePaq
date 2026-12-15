import { pendingRequestsFrom } from './query-rows.ts';
import { markRetryableFailure } from './verifica-retry.ts';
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
  resolveTerminalSatStatusOutcome,
  type CronSweepServiceResult,
  type PendingSatRequestRow,
  type RetryUpdateState,
  type SatEstadoSolicitud,
  type VerificaDescargaServiceResult,
  type VerificaItemResultDto
} from './verifica-outcome.ts';

export type { CronSweepServiceResult, VerificaDescargaServiceResult, VerificaItemResultDto };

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

  if (rfcMismatch || decryptionError || !privateKeyPem || !cerBase64) {
    const message = rfcMismatch
      ? 'La e.firma no corresponde al RFC de la empresa. Registra la correcta y vuelve a solicitar el rango.'
      : 'No se pudo validar la e.firma. Vuelve a registrarla y solicita el rango de nuevo.';
    // No dejar pendientes sin intento en cada barrido. Respetar las verificaciones en curso.
    const now = new Date().toISOString();
    const { error } = await supabase.from('sat_download_requests').update({
      estado_solicitud: 'ERROR', mensaje_sat: message, last_error: message,
      last_attempt_at: now, next_retry_at: null, sync_locked_until: null
    }).eq('company_id', payload.companyId).in('estado_solicitud', ['ACEPTADA', 'EN_PROCESO'])
      .or(`sync_locked_until.is.null,sync_locked_until.lt.${now}`);
    if (error) return { ok: false, status: 500, error: 'No se pudo guardar el error de e.firma.' };
    return { ok: false, status: 400, code: 'FIEL_REAUTH_REQUIRED', error: message };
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
    await Promise.all(pendingRequests.map(r => markRetryableFailure(supabase, r, 'No se pudo autenticar con el SAT.')));
    const errDetail = authErr instanceof Error ? authErr.message : 'Error al autenticar con el SAT';
    return { ok: false, status: 502, error: `Error al autenticar con el SAT: ${errDetail}` };
  }
  let authHeader = rawToken.startsWith('WRAP') ? rawToken : `WRAP access_token="${rawToken}"`;
  let refreshedToken = false;
  const results: VerificaItemResultDto[] = [];
  let unconfirmed = 0;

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
        results.push(await markRetryableFailure(supabase, reqItem, `HTTP ${verRes.status} al verificar solicitud SAT`));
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
        results.push(await markRetryableFailure(supabase, reqItem, `SAT SOAP Fault${faultCodeLabel}`));
        continue;
      }

      const { estadoSol, numCfdis, codEstatus, satMsg } = parsedVer;
      const codigoEstadoSol = codEstatus === '5004' ? '5004' : parsedVer.codigoEstadoSol;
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

      if (codEstatus === '5004' || codigoEstadoSol === '5004') {
        const empty = resolveTerminalSatStatusOutcome({ estadoSol, codEstatus, codigoEstadoSol, satMsg });
        nuevoEstado = empty.nuevoEstado;
        nuevoMensaje = empty.nuevoMensaje;
        retryUpdate = empty.retryUpdate;
      } else if (estadoSol === '3') {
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
          let invalidXml = 0;
          let foreignRfc = 0;
          const resumed = completedPackages.size > 0 && [...completedPackages].every(id => idsPaquetes.includes(id));
          if (!resumed) completedPackages.clear();
          const previouslyProcessed = resumed ? reqItem.cfdis_descargados ?? 0 : 0;
          let completedInserts = 0;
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
              invalidXml += pkgRes.invalidXml ?? 0;
              foreignRfc += pkgRes.foreignRfc ?? 0;
              if (pkgRes.downloadedZip) downloadedAnyNonEmptyZip = true;
              if (pkgRes.hadInsertErrors) hadAnyPackageError = true;
              if (pkgRes.truncatedAtLimit) truncatedAtLimitAny = true;
              skippedLockedTotal += pkgRes.skippedLocked ?? 0;
              skippedQuotaTotal += pkgRes.skippedQuota ?? 0;
              if (!pkgRes.hadInsertErrors && !pkgRes.invalidXml && !pkgRes.foreignRfc && !pkgRes.truncatedAtLimit &&
                  !pkgRes.skippedLocked && !pkgRes.skippedQuota && pkgRes.totalParsed > 0) {
                completedPackages.add(idPaq);
                completedInserts += pkgRes.insertedCount;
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
            invalidXml, foreignRfc, truncatedAtLimitAny, allPackagesCompleted: idsPaquetes.every(id => completedPackages.has(id)),
            previouslyProcessed
          });
          // El acumulado no incluye duplicados y puede incluir bloques de un paquete fallido.
          // Cuando no representa exactamente los paquetes completos, reconcilia todo al reintentar.
          if (resolved.nuevoEstado === 'EN_PROCESO' && (skippedDuplicatesTotal > 0 ||
              previouslyProcessed + completedInserts !== (reqItem.cfdis_descargados ?? 0) + totalIngested)) {
            completedPackages.clear();
          }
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
        nuevoMensaje = retryState.exhausted
          ? 'El SAT rechazó la sesión y se agotaron los reintentos. Genera una nueva solicitud.'
          : `SAT ${codigoEstadoSol}: Token de sesión expirado ante el SAT (EstadoSolicitud 0). Vuelve a verificar para reintentar sin perder tu solicitud.`;
      } else if (['4', '5', '6'].includes(estadoSol)) {
        const terminal = resolveTerminalSatStatusOutcome({
          estadoSol,
          codEstatus,
          codigoEstadoSol,
          satMsg
        });
        nuevoEstado = terminal.nuevoEstado;
        retryUpdate = terminal.retryUpdate;
        nuevoMensaje = terminal.nuevoMensaje;
      }

      const backoffSteps = [2, 5, 10, 20, 30];
      const currentBackoff = Number(reqItem.backoff_minutes) || 0;
      const nextBackoffMinutes = backoffSteps.find((m) => m > currentBackoff) ?? 30;
      if (nuevoEstado === 'EN_PROCESO' && !retryUpdate.next_retry_at) {
        retryUpdate.next_retry_at = new Date(Date.now() + nextBackoffMinutes * 60_000).toISOString();
      }

      const accumulatedCfdis = (Number(reqItem.cfdis_descargados) || 0) + totalIngested;
      const { error: writeError, count: affected } = await supabase
        .from('sat_download_requests')
        .update({
          estado_solicitud: nuevoEstado,
          codigo_estado_sat: codigoEstadoSol,
          sat_numero_cfdis: numCfdis,
          mensaje_sat: nuevoMensaje,
          cfdis_descargados: accumulatedCfdis,
          completed_package_ids: Array.from(completedPackages),
          retry_count: retryUpdate.retry_count,
          next_retry_at: retryUpdate.next_retry_at,
          backoff_minutes: nuevoEstado === 'EN_PROCESO' ? nextBackoffMinutes : (reqItem.backoff_minutes ?? 2),
          last_attempt_at: new Date().toISOString(),
          last_error: retryUpdate.last_error,
          sync_locked_until: null
        }, { count: 'exact' })
        .eq('id', reqItem.id);
      if (writeError || (affected !== undefined && affected !== 1)) throw new Error('No se confirmó la actualización de la solicitud SAT.');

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
        tipoSolicitud: reqItem.tipo_solicitud,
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
      unconfirmed++;
      console.warn('[Verifica item error]', itemErr);
      await supabase.from('sat_download_requests').update({ sync_locked_until: null }).eq('id', reqItem.id);
    }
  }

  if (unconfirmed) {
    return { ok: false, status: 500, error: `No se confirmó la verificación de ${unconfirmed} solicitud(es). Consulta la bitácora y vuelve a verificar.` };
  }
  return {
    ok: true,
    status: 200,
    message: `Verificación completada para ${results.length} solicitudes del SAT.`,
    results
  };
}
