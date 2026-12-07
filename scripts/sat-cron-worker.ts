/**
 * LibrePaq Pro — SAT Background Cron Worker
 * Ejecuta la verificación y descarga desatendida de comprobantes desde el Web Service del SAT.
 * Diseñado para correr en GitHub Actions según el calendario del workflow.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as fflate from 'fflate';
import {
  buildSatAutenticaSoapXml,
  buildSatVerificaDescargaSoapXml,
  buildSatDescargaPaqueteSoapXml,
  decryptPrivateKeyIfNeeded,
  computeSatRetryState
} from '../supabase/functions/sat-soap-sync/crypto-helpers';
import { applyIngestGuards } from '../supabase/functions/sat-soap-sync/ingest-guards';
import { notifySatDownloadCompleted, type MinimalSupabaseAdmin } from '../supabase/functions/_shared/sat-email-notifier';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';

export { decryptPrivateKeyIfNeeded };

export function resolveSupabaseUrl(env: Record<string, string | undefined> = process.env): string {
  return (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
}

function createDefaultSupabaseClient(): SupabaseClient {
  const supabaseUrl = resolveSupabaseUrl();
  if (!supabaseUrl) {
    throw new Error('[SAT Worker] Error de configuración: SUPABASE_URL o VITE_SUPABASE_URL es requerida.');
  }
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!serviceKey) {
    throw new Error('[SAT Worker] Error de seguridad: SUPABASE_SERVICE_ROLE_KEY es requerida.');
  }
  return createClient(supabaseUrl, serviceKey);
}

export interface ClaimedSatRequest {
  id: string;
  id_solicitud_sat: string;
  cfdis_descargados: number | null;
  retry_count?: number | null;
  completed_package_ids?: string[] | null;
}

export interface SatCronWorkerDeps {
  supabase?: SupabaseClient;
  fetchFn?: typeof fetch;
}

type FailureReason =
  | 'claim_failed'
  | 'orphan_reconciliation_failed'
  | 'credential_lookup_failed'
  | 'fiel_incomplete'
  | 'rfc_mismatch'
  | 'rfc_missing'
  | 'fiel_encryption_key_missing'
  | 'fiel_decryption_failed'
  | 'fiel_private_key_invalid'
  | 'sat_auth_failed'
  | 'sat_verify_http_failed'
  | 'sat_verify_invalid_response'
  | 'sat_token_failed'
  | 'sat_package_failed'
  | 'cfdi_ingest_failed'
  | 'request_failed'
  | 'unlock_failed';

export interface SatCronSummary {
  outcome: 'idle' | 'no_claims' | 'ok' | 'partial' | 'blocked';
  claimed: number;
  /** Verification attempts, including failed attempts. */
  processed: number;
  waitingAtSat: number;
  /** Requests with a provider result successfully recorded, without processing errors. */
  verified: number;
  downloadedCfdis: number;
  companiesChecked: number;
  failures: Partial<Record<FailureReason, number>>;
}

export function satCronExitCode(summary: SatCronSummary): 0 | 1 {
  return summary.outcome === 'blocked' ? 1 : 0;
}

export async function authenticateSatWrap(
  certificateBase64: string,
  privateKeyPem: string,
  fetchFn: typeof fetch = fetch
): Promise<string> {
  const { soapXml: autXml } = buildSatAutenticaSoapXml({ certificateBase64, privateKeyPem });
  const autRes = await fetchFn(
    'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/Autenticacion/Autenticacion.svc',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml;charset=UTF-8',
        SOAPAction: 'http://DescargaMasivaTerceros.gob.mx/IAutenticacion/Autentica'
      },
      body: autXml,
      signal: AbortSignal.timeout(12000)
    }
  );
  if (!autRes.ok) {
    throw new Error(`SAT Autentica HTTP ${autRes.status}`);
  }
  const autText = await autRes.text();
  const tokenMatch = autText.match(/<AutenticaResult>(.*?)<\/AutenticaResult>/i);
  const rawToken = tokenMatch?.[1]?.trim() || '';
  if (!rawToken) {
    throw new Error('SAT Autentica no devolvió un token WRAP válido.');
  }
  return rawToken.startsWith('WRAP') ? rawToken : `WRAP access_token="${rawToken}"`;
}

export function buildCronCfdiDocumentRow(params: {
  companyId: string;
  companyRfc: string;
  receptorFallbackName: string;
  xmlRaw: string;
}): { uuid: string; doc: Record<string, unknown> & { fecha?: string; fecha_pago?: string | null; tipo_comprobante?: string } } | null {
  const parsed = parseCfdiXmlString(params.xmlRaw, { requireStamp: true });
  if (!parsed?.uuid) return null;

  const direction =
    parsed.emisorRfc && parsed.emisorRfc.toUpperCase() === params.companyRfc
      ? 'EMITIDO'
      : 'RECIBIDO';
  const id = `cfdi_${crypto.randomUUID().slice(0, 12)}`;

  return {
    uuid: parsed.uuid,
    doc: {
      id,
      company_id: params.companyId,
      uuid: parsed.uuid,
      fecha: parsed.fecha,
      fecha_pago: parsed.fechaPago ?? null,
      tipo_comprobante: parsed.tipoComprobante,
      direction,
      serie: parsed.serie || '',
      folio: parsed.folio || '',
      emisor_rfc: parsed.emisorRfc || 'XAXX010101000',
      emisor_nombre: parsed.emisorNombre || 'PROVEEDOR NACIONAL',
      receptor_rfc: parsed.receptorRfc || params.companyRfc,
      receptor_nombre: parsed.receptorNombre || params.receptorFallbackName,
      concepto_principal: parsed.conceptoPrincipal || 'Operación comercial',
      clave_prod_serv: parsed.claveProdServ || '01010101',
      moneda: parsed.moneda || 'MXN',
      tipo_cambio: parsed.tipoCambio || 1,
      tipo_cambio_invalido: Boolean(parsed.tipoCambioInvalido),
      subtotal: parsed.subtotal || 0,
      descuento: parsed.descuento || 0,
      iva_trasladado: parsed.ivaTrasladado || 0,
      isr_retenido: parsed.isrRetenido || 0,
      iva_retenido: parsed.ivaRetenido || 0,
      total: parsed.total || 0,
      metodo_pago: parsed.metodoPago || 'PUE',
      forma_pago: parsed.formaPago || '03',
      uso_cfdi: parsed.usoCfdi || 'G03',
      uuid_relacionado: parsed.uuidRelacionado || null,
      exportacion: parsed.exportacion ?? null,
      informacion_global: parsed.informacionGlobal ?? null,
      carta_porte: parsed.cartaPorte ?? null,
      status_sat: 'VIGENTE',
      tax_breakdown: parsed.taxBreakdown ?? null,
      related_docs: parsed.relatedDocs ?? null,
      xml_raw: params.xmlRaw
    }
  };
}

async function releaseRequestLock(supabase: SupabaseClient, requestIds: string[]): Promise<void> {
  if (requestIds.length === 0) return;
  const { error } = await supabase
    .from('sat_download_requests')
    .update({ sync_locked_until: null })
    .in('id', requestIds);
  if (error) throw new Error('No se pudo liberar el reclamo.');
}

async function updateRequest(supabase: SupabaseClient, id: string, fields: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.from('sat_download_requests').update(fields).eq('id', id);
  if (error) throw new Error('No se pudo guardar el estado de la solicitud.');
}

async function claimCompanyPendingRequests(
  supabase: SupabaseClient,
  companyId: string
): Promise<ClaimedSatRequest[]> {
  const { data: claimedReqs, error: claimErr } = await supabase.rpc('claim_sat_download_requests_atomic', {
    p_company_id: companyId,
    p_limit: 10
  });
  if (!claimErr && Array.isArray(claimedReqs)) {
    return claimedReqs as ClaimedSatRequest[];
  }
  const isMissingRpc =
    claimErr?.code === 'PGRST202' ||
    claimErr?.code === '42883' ||
    /42883|PGRST202/i.test(claimErr?.message || '');
  if (!isMissingRpc) {
    throw new Error('No se pudieron reclamar solicitudes.');
  }
  const { data: fallbackReqs, error: fallbackErr } = await supabase
    .from('sat_download_requests')
    .select('id, id_solicitud_sat, cfdis_descargados, retry_count, completed_package_ids')
    .eq('company_id', companyId)
    .in('estado_solicitud', ['ACEPTADA', 'EN_PROCESO'])
    .order('created_at', { ascending: false })
    .limit(10);
  if (fallbackErr) throw new Error('No se pudo consultar el reclamo alternativo.');
  return (fallbackReqs as ClaimedSatRequest[] | null) || [];
}

async function collectCandidateCompanyIds(
  supabase: SupabaseClient,
  onFailure: (reason: FailureReason) => void
): Promise<string[]> {
  const { data: pendingRows, error } = await supabase
    .from('sat_download_requests')
    .select('company_id')
    .in('estado_solicitud', ['ACEPTADA', 'EN_PROCESO'])
    .order('created_at', { ascending: false })
    .limit(60);

  if (error) {
    throw new Error('[SAT Worker] Error al consultar solicitudes pendientes.');
  }

  const companyIds = new Set<string>(
    ((pendingRows || []) as Array<{ company_id?: string | null }>)
      .map((r) => String(r.company_id || '').trim())
      .filter(Boolean)
  );

  // Reconciliación proactiva: Detectar solicitudes recientes (<=72h) marcadas TERMINADA pero huérfanas en cfdi_documents
  try {
    const cutoff72hIso = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
    const { data: terminatedRequests, error: terminatedError } = await supabase
      .from('sat_download_requests')
      .select('id, company_id, id_solicitud_sat, tipo_solicitud, fecha_inicial, fecha_final, cfdis_descargados, created_at')
      .eq('estado_solicitud', 'TERMINADA')
      .gt('cfdis_descargados', 0)
      .gte('created_at', cutoff72hIso)
      .order('created_at', { ascending: false })
      .limit(20);

    if (terminatedError) throw new Error();
    if (terminatedRequests && terminatedRequests.length > 0) {
      for (const req of terminatedRequests as Array<{
        id: string;
        company_id: string;
        id_solicitud_sat: string;
        tipo_solicitud?: string | null;
        fecha_inicial: string;
        fecha_final: string;
      }>) {
        const tipoUpper = String(req.tipo_solicitud || '').trim().toUpperCase();
        const expectedDirection =
          tipoUpper === 'EMITIDOS' ? 'EMITIDO' : tipoUpper === 'RECIBIDOS' ? 'RECIBIDO' : null;
        let countQuery = supabase
          .from('cfdi_documents')
          .select('id', { count: 'exact', head: true })
          .eq('company_id', req.company_id)
          .gte('fecha', req.fecha_inicial)
          .lte('fecha', `${req.fecha_final}T23:59:59`);
        if (expectedDirection) {
          countQuery = countQuery.eq('direction', expectedDirection);
        }
        const { count, error: countError } = await countQuery;
        if (countError) {
          onFailure('orphan_reconciliation_failed');
          continue;
        }

        if (count === 0) {
          try {
            await updateRequest(supabase, req.id, {
              estado_solicitud: 'EN_PROCESO',
              mensaje_sat: 'SAT 5000: Reabriendo descarga de paquetes para sincronización física en Bóveda ADD...'
            });
          } catch {
            onFailure('orphan_reconciliation_failed');
            continue;
          }
          companyIds.add(req.company_id);
        }
      }
    }
  } catch {
    onFailure('orphan_reconciliation_failed');
  }

  return Array.from(companyIds);
}

export async function runSatCronWorker(deps?: SatCronWorkerDeps): Promise<SatCronSummary> {
  const supabase = deps?.supabase ?? createDefaultSupabaseClient();
  const fetchFn = deps?.fetchFn ?? fetch;
  const failures: SatCronSummary['failures'] = {};
  const fail = (reason: FailureReason) => { failures[reason] = (failures[reason] ?? 0) + 1; };

  async function unlock(ids: string[]) {
    try {
      await releaseRequestLock(supabase, ids);
    } catch {
      fail('unlock_failed');
    }
  }

  const candidateCompanies = await collectCandidateCompanyIds(supabase, fail);
  let totalDownloaded = 0;
  let totalProcessed = 0;
  let waitingAtSat = 0;
  let verified = 0;
  let claimed = 0;
  let companiesChecked = 0;

  for (const companyId of candidateCompanies) {
    let requests: ClaimedSatRequest[];
    try {
      requests = await claimCompanyPendingRequests(supabase, companyId);
    } catch {
      fail('claim_failed');
      continue;
    }
    if (requests.length === 0) continue;

    companiesChecked++;
    claimed += requests.length;
    const claimedIds = requests.map((r) => r.id);

    let creds: { cer_base64?: string | null; private_key_pem?: string | null; rfc_titular?: string | null } | null;
    let comp: { rfc?: string | null; name?: string | null } | null;
    try {
      const credentials = await supabase
        .from('fiel_credentials')
        .select('cer_base64, private_key_pem, rfc_titular')
        .eq('company_id', companyId)
        .maybeSingle<NonNullable<typeof creds>>();
      if (credentials.error) throw new Error();
      creds = credentials.data;
      const company = await supabase
        .from('companies')
        .select('rfc, name')
        .eq('id', companyId)
        .maybeSingle<NonNullable<typeof comp>>();
      if (company.error) throw new Error();
      comp = company.data;
    } catch {
      fail('credential_lookup_failed');
      await unlock(claimedIds);
      continue;
    }
    if (!creds?.private_key_pem || !creds.cer_base64) {
      fail('fiel_incomplete');
      await unlock(claimedIds);
      continue;
    }

    const fielRfc = String(creds.rfc_titular || '').trim().toUpperCase();
    const dbCompanyRfc = String(comp?.rfc || '').trim().toUpperCase();
    if (dbCompanyRfc && fielRfc && fielRfc !== dbCompanyRfc) {
      fail('rfc_mismatch');
      await unlock(claimedIds);
      continue;
    }
    const companyRfc = fielRfc || dbCompanyRfc;
    if (!companyRfc) {
      fail('rfc_missing');
      await unlock(claimedIds);
      continue;
    }

    let decryptedPrivateKeyPem: string;
    try {
      decryptedPrivateKeyPem = await decryptPrivateKeyIfNeeded(creds.private_key_pem);
    } catch (err) {
      // Only map the helper's configuration error to a fixed label, never log it.
      fail(err instanceof Error && err.message.startsWith('FIEL_ENCRYPTION_KEY es requerida')
        ? 'fiel_encryption_key_missing' : 'fiel_decryption_failed');
      await unlock(claimedIds);
      continue;
    }

    let authHeader: string;
    try {
      authHeader = await authenticateSatWrap(creds.cer_base64, decryptedPrivateKeyPem, fetchFn);
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      fail(code === 'ERR_OSSL_PEM_NO_START_LINE' || code === 'ERR_OSSL_UNSUPPORTED'
        ? 'fiel_private_key_invalid' : 'sat_auth_failed');
      await unlock(claimedIds);
      continue;
    }

    let refreshedToken = false;

    for (const req of requests) {
      totalProcessed++;
      try {
        const callVerifica = async (tokenHeader: string) => {
          const { soapXml: verXml } = buildSatVerificaDescargaSoapXml({
            rfcSolicitante: companyRfc,
            idSolicitudSat: req.id_solicitud_sat,
            certificateBase64: creds.cer_base64!,
            privateKeyPem: decryptedPrivateKeyPem
          });
          return await fetchFn(
            'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/VerificaSolicitudDescargaService.svc',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'text/xml;charset=UTF-8',
                SOAPAction:
                  'http://DescargaMasivaTerceros.sat.gob.mx/IVerificaSolicitudDescargaService/VerificaSolicitudDescarga',
                Authorization: tokenHeader
              },
              body: verXml,
              signal: AbortSignal.timeout(12000)
            }
          );
        };

        let verRes = await callVerifica(authHeader);
        if (!verRes.ok) {
          fail('sat_verify_http_failed');
          const retryState = computeSatRetryState({
            currentRetryCount: Number(req.retry_count) || 0,
            lastError: `HTTP ${verRes.status} al verificar solicitud SAT`
          });
          await updateRequest(supabase, req.id, {
            estado_solicitud: retryState.exhausted ? 'ERROR' : 'EN_PROCESO',
            retry_count: retryState.retry_count,
            next_retry_at: retryState.next_retry_at,
            last_error: retryState.last_error,
            sync_locked_until: null
          });
          continue;
        }

        let verText = await verRes.text();
        let estadoSol = verText.match(/EstadoSolicitud="(\d+)"/i)?.[1];

        // EstadoSolicitud === '0' indica token WRAP expirado o inválido: renovar y reintentar una vez.
        if (estadoSol === '0' && !refreshedToken) {
          try {
            authHeader = await authenticateSatWrap(creds.cer_base64, decryptedPrivateKeyPem, fetchFn);
            refreshedToken = true;
            verRes = await callVerifica(authHeader);
            if (verRes.ok) {
              verText = await verRes.text();
              estadoSol = verText.match(/EstadoSolicitud="(\d+)"/i)?.[1];
            }
          } catch {
            // Mantener EN_PROCESO si falla renovación temporal
          }
        }

        if (!estadoSol || !['0', '1', '2', '3', '4', '5', '6'].includes(estadoSol)) {
          fail('sat_verify_invalid_response');
          const retryState = computeSatRetryState({
            currentRetryCount: Number(req.retry_count) || 0,
            lastError: 'Respuesta SOAP inválida al verificar solicitud SAT'
          });
          await updateRequest(supabase, req.id, {
            estado_solicitud: retryState.exhausted ? 'ERROR' : 'EN_PROCESO',
            retry_count: retryState.retry_count,
            next_retry_at: retryState.next_retry_at,
            last_error: retryState.last_error,
            sync_locked_until: null
          });
          continue;
        }

        const codEstatus = verText.match(/CodEstatus="(\d+)"/i)?.[1] || '5000';
        const codigoEstadoSol = verText.match(/CodigoEstadoSolicitud="(\d+)"/i)?.[1] || codEstatus;

        if (estadoSol === '0') {
          fail('sat_token_failed');
          const retryState = computeSatRetryState({
            currentRetryCount: Number(req.retry_count) || 0,
            lastError: `SAT ${codigoEstadoSol}: Token de sesión expirado (EstadoSolicitud 0)`
          });
          await updateRequest(supabase, req.id, {
          estado_solicitud: retryState.exhausted ? 'ERROR' : 'EN_PROCESO',
          codigo_estado_sat: codigoEstadoSol,
          mensaje_sat: `SAT ${codigoEstadoSol}: Token de sesión expirado ante el SAT (EstadoSolicitud 0). Se reintentará en el siguiente ciclo.`,
          retry_count: retryState.retry_count,
          next_retry_at: retryState.next_retry_at,
          last_error: retryState.last_error,
          sync_locked_until: null
        });
          continue;
        }

        if (estadoSol === '1' || estadoSol === '2') {
          await updateRequest(supabase, req.id, {
          estado_solicitud: 'EN_PROCESO',
          codigo_estado_sat: codigoEstadoSol,
          mensaje_sat: `SAT Estado ${estadoSol}: El SAT continúa empaquetando tus comprobantes.`,
          sync_locked_until: null
        });
          waitingAtSat++;
          verified++;
          continue;
        }

        if (['4', '5', '6'].includes(estadoSol) || codEstatus === '5004' || codigoEstadoSol === '5004') {
          await updateRequest(supabase, req.id, {
          estado_solicitud: 'ERROR',
          codigo_estado_sat: codigoEstadoSol,
          mensaje_sat: `SAT: Solicitud rechazada, vencida o con error en el SAT (Código ${codigoEstadoSol || estadoSol}).`,
          sync_locked_until: null
        });
          verified++;
          continue;
        }

        if (estadoSol === '3') {
          const numCfdis = parseInt(verText.match(/NumeroCFDIs="(\d+)"/i)?.[1] || '0', 10);
          const packageMatches = Array.from(
            verText.matchAll(/<(?:[A-Za-z_][\w.-]*:)?IdsPaquetes\b[^>]*>([^<]+)<\/(?:[A-Za-z_][\w.-]*:)?IdsPaquetes>/gi)
          );
          const parsedPackageIds = packageMatches
            .map((m) => (m[1] ? m[1].trim() : ''))
            .filter(Boolean);

          if (numCfdis === 0 && parsedPackageIds.length === 0) {
            await updateRequest(supabase, req.id, {
            estado_solicitud: 'TERMINADA',
            codigo_estado_sat: '5000',
            cfdis_descargados: 0,
            mensaje_sat: 'SAT 5000: Solicitud completada por el SAT (0 comprobantes en el periodo).',
            sync_locked_until: null
          });
            verified++;
            continue;
          }

          const packageIds =
            parsedPackageIds.length > 0 ? parsedPackageIds : [`${req.id_solicitud_sat}_01`];
          const completedPackages = new Set<string>(
            Array.isArray(req.completed_package_ids) ? req.completed_package_ids : []
          );
          const downloadedPackagesThisRun: string[] = [];

          const parsedList: Array<{
            doc: Record<string, unknown> & { fecha?: string; fecha_pago?: string | null; tipo_comprobante?: string };
            uuid: string;
          }> = [];
          let hadDownloadError = false;
          let truncatedAtLimit = false;

          for (const idPaquete of packageIds) {
            if (completedPackages.has(idPaquete)) continue;

            const { soapXml: descXml } = buildSatDescargaPaqueteSoapXml({
              rfcSolicitante: companyRfc,
              idPaqueteSat: idPaquete,
              certificateBase64: creds.cer_base64,
              privateKeyPem: decryptedPrivateKeyPem
            });

            const descRes = await fetchFn(
              'https://cfdidescargamasiva.clouda.sat.gob.mx/DescargaMasivaService.svc',
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'text/xml;charset=UTF-8',
                  SOAPAction:
                    'http://DescargaMasivaTerceros.sat.gob.mx/IDescargaMasivaTercerosService/Descargar',
                  Authorization: authHeader
                },
                body: descXml,
                signal: AbortSignal.timeout(30000)
              }
            );

            if (!descRes.ok) {
              hadDownloadError = true;
              continue;
            }

            const descText = await descRes.text();
            const paqueteMatch = descText.match(
              /<(?:[A-Za-z_][\w.-]*:)?Paquete\b[^>]*>([^<]+)<\/(?:[A-Za-z_][\w.-]*:)?Paquete>/i
            );
            if (!paqueteMatch) {
              hadDownloadError = true;
              continue;
            }

            let unzipped: Record<string, Uint8Array>;
            try {
              const zipBytes = Buffer.from(paqueteMatch[1] || '', 'base64');
              if (zipBytes.length > 100 * 1024 * 1024) {
                hadDownloadError = true;
                continue;
              }
              let entryCount = 0;
              let totalUncompressedBytes = 0;
              unzipped = fflate.unzipSync(new Uint8Array(zipBytes), {
                filter(file) {
                  entryCount += 1;
                  totalUncompressedBytes += file.originalSize;
                  const withinLimits =
                    entryCount <= 5000 &&
                    file.originalSize <= 50 * 1024 * 1024 &&
                    totalUncompressedBytes <= 90 * 1024 * 1024;
                  if (!withinLimits) truncatedAtLimit = true;
                  return withinLimits;
                }
              });
            } catch {
              hadDownloadError = true;
              continue;
            }

            for (const fName of Object.keys(unzipped)) {
              if (!fName.toLowerCase().endsWith('.xml')) continue;
              try {
                const xmlRaw = new TextDecoder('utf-8').decode(unzipped[fName]);
                const mapped = buildCronCfdiDocumentRow({
                  companyId,
                  companyRfc,
                  receptorFallbackName: comp?.name || 'EMPRESA CONTABLE',
                  xmlRaw
                });
                if (mapped) parsedList.push(mapped);
              } catch {
                // Ignore unreadable entries without emitting their names or payloads.
              }
            }
            downloadedPackagesThisRun.push(idPaquete);
          }

          // Deduplicación intra-lote contra Bóveda ADD existente
          const allUuids = Array.from(new Set(parsedList.map((p) => p.uuid)));
          const existingUuids = new Set<string>();
          for (let i = 0; i < allUuids.length; i += 100) {
            const chunk = allUuids.slice(i, i + 100);
            const { data: exRows } = await supabase
              .from('cfdi_documents')
              .select('uuid')
              .eq('company_id', companyId)
              .in('uuid', chunk);
            if (exRows) {
              for (const row of exRows as Array<{ uuid: string }>) existingUuids.add(row.uuid);
            }
          }

          const toInsert: Array<Record<string, unknown> & { fecha?: string; fecha_pago?: string | null; tipo_comprobante?: string }> = [];
          let skippedDuplicates = 0;
          for (const item of parsedList) {
            if (existingUuids.has(item.uuid)) {
              skippedDuplicates++;
              continue;
            }
            existingUuids.add(item.uuid);
            toInsert.push(item.doc);
          }

          // Guardas de ingesta (period_locks y workspace_quotas) equivalentes a Edge Function
          const guarded = await applyIngestGuards(
            supabase as unknown as Parameters<typeof applyIngestGuards>[0],
            companyId,
            toInsert
          );

          let insertedCount = 0;
          let hadInsertError = false;
          for (let i = 0; i < guarded.allowed.length; i += 50) {
            const batch = guarded.allowed.slice(i, i + 50);
            const { data: insertedRows, error: insErr } = await supabase
              .from('cfdi_documents')
              .upsert(batch, { onConflict: 'company_id,uuid', ignoreDuplicates: true })
              .select('id');
            if (!insErr) {
              const inserted = Array.isArray(insertedRows) ? insertedRows.length : 0;
              insertedCount += inserted;
              skippedDuplicates += Math.max(0, batch.length - inserted);
            } else {
              hadInsertError = true;
            }
          }

          totalDownloaded += insertedCount;
          const accumulatedCfdis = (Number(req.cfdis_descargados) || 0) + insertedCount;

          const shouldMarkEmptyError =
            !hadInsertError && !hadDownloadError && numCfdis > 0 && parsedList.length === 0 && downloadedPackagesThisRun.length > 0;
          if (!hadInsertError && !shouldMarkEmptyError) {
            for (const pkgId of downloadedPackagesThisRun) {
              completedPackages.add(pkgId);
            }
          }
          const completedPkgArray = Array.from(completedPackages);

          if (hadInsertError) fail('cfdi_ingest_failed');
          if (hadDownloadError) fail('sat_package_failed');
          if (hadInsertError || hadDownloadError) {
            const retryState = computeSatRetryState({
              currentRetryCount: Number(req.retry_count) || 0,
              lastError: hadInsertError
                ? 'Error al guardar lote de CFDIs en cfdi_documents'
                : 'Error al descargar/descomprimir paquete SAT'
            });
            await updateRequest(supabase, req.id, {
            estado_solicitud: retryState.exhausted ? 'ERROR' : 'EN_PROCESO',
            cfdis_descargados: accumulatedCfdis,
            completed_package_ids: completedPkgArray,
            retry_count: retryState.retry_count,
            next_retry_at: retryState.next_retry_at,
            last_error: retryState.last_error,
            mensaje_sat: retryState.exhausted
              ? `SAT 5000: Se alcanzó el máximo de reintentos (${retryState.retry_count}) al descargar/guardar CFDIs (+${insertedCount} insertados).`
              : `SAT 5000: Error parcial al descargar o guardar CFDIs (+${insertedCount} insertados). Se reintentará en el siguiente ciclo.`,
            sync_locked_until: null
          });
          } else if (shouldMarkEmptyError) {
            fail('sat_package_failed');
            await updateRequest(supabase, req.id, {
            estado_solicitud: 'ERROR',
            codigo_estado_sat: codigoEstadoSol,
            cfdis_descargados: accumulatedCfdis,
            id_paquete_sat: packageIds.join(','),
            last_error: 'Paquete SAT sin XMLs válidos',
            mensaje_sat: `SAT 5000: El paquete reportó ${numCfdis} CFDI(s) pero no se extrajo ningún XML válido.`,
            sync_locked_until: null
          });
          } else if (truncatedAtLimit) {
            await updateRequest(supabase, req.id, {
            estado_solicitud: 'PARCIAL',
            codigo_estado_sat: '5000',
            cfdis_descargados: accumulatedCfdis,
            completed_package_ids: completedPkgArray,
            retry_count: 0,
            next_retry_at: null,
            last_error: null,
            id_paquete_sat: packageIds.join(','),
            mensaje_sat: `SAT 5000: Descarga parcial (+${insertedCount} nuevos, ${skippedDuplicates} existentes): el paquete superó los límites de extracción (5,000 archivos o 90 MB).`,
            sync_locked_until: null
          });
          } else if (guarded.skippedLocked > 0 || guarded.skippedQuota > 0) {
            await updateRequest(supabase, req.id, {
            estado_solicitud: 'PARCIAL',
            codigo_estado_sat: '5000',
            cfdis_descargados: accumulatedCfdis,
            completed_package_ids: completedPkgArray,
            retry_count: 0,
            next_retry_at: null,
            last_error: null,
            id_paquete_sat: packageIds.join(','),
            mensaje_sat: `SAT 5000: Descarga parcial (+${insertedCount} nuevos). ${guarded.skippedLocked} omitidos por periodos cerrados y ${guarded.skippedQuota} por cupo mensual.`,
            sync_locked_until: null
          });
          } else {
            await updateRequest(supabase, req.id, {
            estado_solicitud: 'TERMINADA',
            codigo_estado_sat: '5000',
            completed_package_ids: completedPkgArray,
            retry_count: 0,
            next_retry_at: null,
            last_error: null,
            mensaje_sat:
              insertedCount > 0 || skippedDuplicates === 0
                ? `SAT 5000: ${insertedCount} comprobantes descargados e integrados exitosamente.`
                : `SAT 5000: Paquete procesado; los ${skippedDuplicates} comprobantes ya existían en la Bóveda ADD.`,
            cfdis_descargados: accumulatedCfdis,
            id_paquete_sat: packageIds.join(','),
            sync_locked_until: null
          });
          }
          if (!hadInsertError && !hadDownloadError && (numCfdis === 0 || parsedList.length > 0)) verified++;
          if ((truncatedAtLimit || guarded.skippedLocked > 0 || guarded.skippedQuota > 0 || (!hadInsertError && !hadDownloadError && (numCfdis === 0 || parsedList.length > 0))) && accumulatedCfdis > 0) {
            await notifySatDownloadCompleted(supabase as unknown as MinimalSupabaseAdmin, {
              requestId: req.id,
              companyId,
              estadoSolicitud: truncatedAtLimit || guarded.skippedLocked > 0 || guarded.skippedQuota > 0 ? 'PARCIAL' : 'TERMINADA',
              cfdisDescargados: accumulatedCfdis
            });
          }
        }
      } catch (err: unknown) {
        fail('request_failed');
        const retryState = computeSatRetryState({
          currentRetryCount: Number(req.retry_count) || 0,
          lastError: err instanceof Error ? err.message : 'Error inesperado al procesar solicitud SAT'
        });
        await updateRequest(supabase, req.id, {
          estado_solicitud: retryState.exhausted ? 'ERROR' : 'EN_PROCESO',
          retry_count: retryState.retry_count,
          next_retry_at: retryState.next_retry_at,
          last_error: retryState.last_error,
          sync_locked_until: null
        });
      }
    }
  }

  const hasFailures = Object.keys(failures).length > 0;
  const outcome = hasFailures ? (verified > 0 || totalDownloaded > 0 ? 'partial' : 'blocked')
    : claimed > 0 ? 'ok' : candidateCompanies.length > 0 ? 'no_claims' : 'idle';
  return { outcome, claimed, processed: totalProcessed, waitingAtSat, verified,
    downloadedCfdis: totalDownloaded, companiesChecked, failures };
}

if (import.meta.main) {
  runSatCronWorker()
    .then((summary) => {
      console.log('[SAT Worker] Resumen:', JSON.stringify(summary));
      if (summary.outcome === 'partial') {
        console.warn('::warning::SAT Worker: algunas operaciones quedaron bloqueadas. Consulta los contadores.');
      } else if (summary.outcome === 'blocked') {
        console.error(`::error::SAT Worker blocked: ${JSON.stringify(summary.failures)}`);
      }
      process.exitCode = satCronExitCode(summary);
    })
    .catch(() => {
      console.error('[SAT Worker] Falló el inicio o la consulta de la cola. Verifica la configuración y el acceso a Supabase.');
      process.exitCode = 1;
    });
}
