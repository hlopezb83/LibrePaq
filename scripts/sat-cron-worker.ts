/**
 * LibrePaq Pro — SAT Background Cron Worker
 * Ejecuta la verificación y descarga desatendida de comprobantes desde el Web Service del SAT.
 * Diseñado para correr en GitHub Actions (cron cada 15 min), Supabase o Daemon local.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as fflate from 'fflate';
import {
  buildSatAutenticaSoapXml,
  buildSatVerificaDescargaSoapXml,
  buildSatDescargaPaqueteSoapXml,
  decryptPrivateKeyIfNeeded
} from '../supabase/functions/sat-soap-sync/crypto-helpers';
import { applyIngestGuards } from '../supabase/functions/sat-soap-sync/ingest-guards';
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
}

export interface SatCronWorkerDeps {
  supabase?: SupabaseClient;
  fetchFn?: typeof fetch;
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
  await supabase
    .from('sat_download_requests')
    .update({ sync_locked_until: null })
    .in('id', requestIds);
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
    console.warn(`[SAT Worker] No se pudieron reclamar solicitudes de ${companyId}:`, claimErr?.message);
    return [];
  }
  const { data: fallbackReqs } = await supabase
    .from('sat_download_requests')
    .select('id, id_solicitud_sat, cfdis_descargados')
    .eq('company_id', companyId)
    .in('estado_solicitud', ['ACEPTADA', 'EN_PROCESO'])
    .order('created_at', { ascending: false })
    .limit(10);
  return (fallbackReqs as ClaimedSatRequest[] | null) || [];
}

async function collectCandidateCompanyIds(supabase: SupabaseClient): Promise<string[]> {
  const { data: pendingRows, error } = await supabase
    .from('sat_download_requests')
    .select('company_id')
    .in('estado_solicitud', ['ACEPTADA', 'EN_PROCESO'])
    .order('created_at', { ascending: false })
    .limit(60);

  if (error) {
    throw new Error(`[SAT Worker] Error al consultar solicitudes pendientes: ${error.message}`);
  }

  const companyIds = new Set<string>(
    ((pendingRows || []) as Array<{ company_id?: string | null }>)
      .map((r) => String(r.company_id || '').trim())
      .filter(Boolean)
  );

  // Reconciliación proactiva: Detectar solicitudes recientes (<=72h) marcadas TERMINADA pero huérfanas en cfdi_documents
  try {
    const cutoff72hIso = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
    const { data: terminatedRequests } = await supabase
      .from('sat_download_requests')
      .select('id, company_id, id_solicitud_sat, tipo_solicitud, fecha_inicial, fecha_final, cfdis_descargados, created_at')
      .eq('estado_solicitud', 'TERMINADA')
      .gt('cfdis_descargados', 0)
      .gte('created_at', cutoff72hIso)
      .order('created_at', { ascending: false })
      .limit(20);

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
        const { count } = await countQuery;

        if (count === 0) {
          console.warn(`[SAT Worker] Reconciliando solicitud huérfana ${req.id_solicitud_sat}: marcada TERMINADA pero con 0 CFDIs. Reabriendo para ingesta física.`);
          await supabase
            .from('sat_download_requests')
            .update({
              estado_solicitud: 'EN_PROCESO',
              mensaje_sat: 'SAT 5000: Reabriendo descarga de paquetes para sincronización física en Bóveda ADD...'
            })
            .eq('id', req.id);
          companyIds.add(req.company_id);
        }
      }
    }
  } catch (reconErr) {
    console.warn('[SAT Worker] Error en reconciliación de solicitudes huérfanas:', reconErr);
  }

  return Array.from(companyIds);
}

export async function runSatCronWorker(deps?: SatCronWorkerDeps): Promise<{
  processed: number;
  downloadedCfdis: number;
  companiesChecked: number;
}> {
  const supabase = deps?.supabase ?? createDefaultSupabaseClient();
  const fetchFn = deps?.fetchFn ?? fetch;

  console.log(`[SAT Worker] Iniciando ciclo de verificación: ${new Date().toISOString()}`);

  const candidateCompanies = await collectCandidateCompanyIds(supabase);
  if (candidateCompanies.length === 0) {
    console.log('[SAT Worker] No hay solicitudes pendientes ni huérfanas. Todas las empresas al día.');
    return { processed: 0, downloadedCfdis: 0, companiesChecked: 0 };
  }

  let totalDownloaded = 0;
  let totalProcessed = 0;
  let companiesChecked = 0;

  for (const companyId of candidateCompanies) {
    const requests = await claimCompanyPendingRequests(supabase, companyId);
    if (requests.length === 0) continue;

    companiesChecked++;
    const claimedIds = requests.map((r) => r.id);
    console.log(`\n--- Procesando empresa: ${companyId} (${requests.length} solicitudes reclamadas) ---`);

    const { data: creds } = await supabase
      .from('fiel_credentials')
      .select('cer_base64, private_key_pem, rfc_titular')
      .eq('company_id', companyId)
      .maybeSingle<{ cer_base64?: string | null; private_key_pem?: string | null; rfc_titular?: string | null }>();

    if (!creds || !creds.private_key_pem || !creds.cer_base64) {
      console.warn(`[SAT Worker] Empresa ${companyId} sin credenciales e.firma completas, omitiendo.`);
      await releaseRequestLock(supabase, claimedIds);
      continue;
    }

    const { data: comp } = await supabase
      .from('companies')
      .select('rfc, name')
      .eq('id', companyId)
      .maybeSingle<{ rfc?: string | null; name?: string | null }>();

    const fielRfc = String(creds.rfc_titular || '').trim().toUpperCase();
    const dbCompanyRfc = String(comp?.rfc || '').trim().toUpperCase();
    const rfcMismatch = Boolean(dbCompanyRfc && fielRfc && fielRfc !== dbCompanyRfc);
    if (rfcMismatch) {
      console.warn(
        `[SAT Worker] RFC mismatch en empresa ${companyId}: fiel_credentials.rfc_titular (${fielRfc}) !== companies.rfc (${dbCompanyRfc}), omitiendo.`
      );
      await releaseRequestLock(supabase, claimedIds);
      continue;
    }

    const rfcCandidate = creds.rfc_titular || comp?.rfc;
    if (!rfcCandidate) {
      console.warn(`[SAT Worker] Empresa ${companyId} sin RFC registrado en credenciales ni perfil, omitiendo.`);
      await releaseRequestLock(supabase, claimedIds);
      continue;
    }
    const companyRfc = rfcCandidate.trim().toUpperCase();

    let decryptedPrivateKeyPem: string;
    try {
      decryptedPrivateKeyPem = await decryptPrivateKeyIfNeeded(creds.private_key_pem);
    } catch (decErr) {
      console.warn(`[SAT Worker] No se pudo desencriptar private_key_pem para ${companyRfc}:`, decErr);
      await releaseRequestLock(supabase, claimedIds);
      continue;
    }

    let authHeader = '';
    try {
      authHeader = await authenticateSatWrap(creds.cer_base64, decryptedPrivateKeyPem, fetchFn);
    } catch (authErr) {
      console.warn(`[SAT Worker] Error autenticando ante el SAT para ${companyRfc}:`, authErr);
      await releaseRequestLock(supabase, claimedIds);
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
          await releaseRequestLock(supabase, [req.id]);
          continue;
        }

        let verText = await verRes.text();
        let estadoSol = verText.match(/EstadoSolicitud="(\d+)"/i)?.[1] || '2';

        // EstadoSolicitud === '0' indica token WRAP expirado o inválido: renovar y reintentar una vez.
        if (estadoSol === '0' && !refreshedToken) {
          try {
            authHeader = await authenticateSatWrap(creds.cer_base64, decryptedPrivateKeyPem, fetchFn);
            refreshedToken = true;
            verRes = await callVerifica(authHeader);
            if (verRes.ok) {
              verText = await verRes.text();
              estadoSol = verText.match(/EstadoSolicitud="(\d+)"/i)?.[1] || '2';
            }
          } catch {
            // Mantener EN_PROCESO si falla renovación temporal
          }
        }

        const codEstatus = verText.match(/CodEstatus="(\d+)"/i)?.[1] || '5000';
        const codigoEstadoSol = verText.match(/CodigoEstadoSolicitud="(\d+)"/i)?.[1] || codEstatus;

        if (estadoSol === '0') {
          console.warn(`[SAT Worker] Token WRAP expirado/inválido para ${req.id_solicitud_sat} (Estado 0). Se mantiene EN_PROCESO para reintento.`);
          await supabase
            .from('sat_download_requests')
            .update({
              estado_solicitud: 'EN_PROCESO',
              codigo_estado_sat: codigoEstadoSol,
              mensaje_sat: `SAT ${codigoEstadoSol}: Token de sesión expirado ante el SAT (EstadoSolicitud 0). Se reintentará en el siguiente ciclo.`,
              sync_locked_until: null
            })
            .eq('id', req.id);
          continue;
        }

        if (estadoSol === '1' || estadoSol === '2') {
          console.log(`[SAT Worker] Solicitud ${req.id_solicitud_sat} sigue en proceso en el SAT (Estado ${estadoSol}).`);
          await supabase
            .from('sat_download_requests')
            .update({
              estado_solicitud: 'EN_PROCESO',
              codigo_estado_sat: codigoEstadoSol,
              mensaje_sat: `SAT Estado ${estadoSol}: El SAT continúa empaquetando tus comprobantes.`,
              sync_locked_until: null
            })
            .eq('id', req.id);
          continue;
        }

        if (['4', '5', '6'].includes(estadoSol) || codEstatus === '5004' || codigoEstadoSol === '5004') {
          console.warn(`[SAT Worker] Solicitud ${req.id_solicitud_sat} rechazada/vencida en el SAT (Código ${estadoSol}).`);
          await supabase
            .from('sat_download_requests')
            .update({
              estado_solicitud: 'ERROR',
              codigo_estado_sat: codigoEstadoSol,
              mensaje_sat: `SAT: Solicitud rechazada, vencida o con error en el SAT (Código ${codigoEstadoSol || estadoSol}).`,
              sync_locked_until: null
            })
            .eq('id', req.id);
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
            await supabase
              .from('sat_download_requests')
              .update({
                estado_solicitud: 'TERMINADA',
                codigo_estado_sat: '5000',
                cfdis_descargados: 0,
                mensaje_sat: 'SAT 5000: Solicitud completada por el SAT (0 comprobantes en el periodo).',
                sync_locked_until: null
              })
              .eq('id', req.id);
            continue;
          }

          const packageIds =
            parsedPackageIds.length > 0 ? parsedPackageIds : [`${req.id_solicitud_sat}_01`];

          console.log(`[SAT Worker] Solicitud ${req.id_solicitud_sat} LISTA. Paquetes reportados: ${packageIds.join(', ')}`);

          const parsedList: Array<{
            doc: Record<string, unknown> & { fecha?: string; fecha_pago?: string | null; tipo_comprobante?: string };
            uuid: string;
          }> = [];
          let hadDownloadError = false;
          let truncatedAtLimit = false;

          for (const idPaquete of packageIds) {
            console.log(`[SAT Worker] Descargando paquete ${idPaquete}...`);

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
              console.warn(`[SAT Worker] Falló descarga HTTP de ${idPaquete}: ${descRes.status}`);
              continue;
            }

            const descText = await descRes.text();
            const paqueteMatch = descText.match(
              /<(?:[A-Za-z_][\w.-]*:)?Paquete\b[^>]*>([^<]+)<\/(?:[A-Za-z_][\w.-]*:)?Paquete>/i
            );
            if (!paqueteMatch) {
              hadDownloadError = true;
              console.warn(`[SAT Worker] Paquete ${idPaquete} sin contenido base64 en respuesta SAT.`);
              continue;
            }

            let unzipped: Record<string, Uint8Array>;
            try {
              const zipBytes = Buffer.from(paqueteMatch[1] || '', 'base64');
              if (zipBytes.length > 100 * 1024 * 1024) {
                hadDownloadError = true;
                console.warn(`[SAT Worker] Paquete ${idPaquete} excede límite de seguridad (100MB). Omitiendo.`);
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
            } catch (zipErr) {
              hadDownloadError = true;
              console.warn(`[SAT Worker] Error descomprimiendo paquete ZIP ${idPaquete}:`, zipErr);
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
              } catch (xmlParseErr) {
                console.warn(`[SAT Worker] XML individual inválido en ${fName}, omitiendo:`, xmlParseErr);
              }
            }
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
              console.warn('[SAT Worker] Error en batch insert CFDI:', insErr.message);
            }
          }

          totalDownloaded += insertedCount;
          const accumulatedCfdis = (Number(req.cfdis_descargados) || 0) + insertedCount;
          console.log(`[SAT Worker] Solicitud ${req.id_solicitud_sat} integrada: +${insertedCount} XMLs.`);

          if (hadInsertError || hadDownloadError) {
            await supabase
              .from('sat_download_requests')
              .update({
                estado_solicitud: 'EN_PROCESO',
                cfdis_descargados: accumulatedCfdis,
                mensaje_sat: `SAT 5000: Error parcial al descargar o guardar CFDIs (+${insertedCount} insertados). Se reintentará en el siguiente ciclo.`,
                sync_locked_until: null
              })
              .eq('id', req.id);
          } else if (numCfdis > 0 && parsedList.length === 0) {
            await supabase
              .from('sat_download_requests')
              .update({
                estado_solicitud: 'ERROR',
                codigo_estado_sat: codigoEstadoSol,
                cfdis_descargados: accumulatedCfdis,
                id_paquete_sat: packageIds.join(','),
                mensaje_sat: `SAT 5000: El paquete reportó ${numCfdis} CFDI(s) pero no se extrajo ningún XML válido.`,
                sync_locked_until: null
              })
              .eq('id', req.id);
          } else if (truncatedAtLimit) {
            await supabase
              .from('sat_download_requests')
              .update({
                estado_solicitud: 'PARCIAL',
                codigo_estado_sat: '5000',
                cfdis_descargados: accumulatedCfdis,
                id_paquete_sat: packageIds.join(','),
                mensaje_sat: `SAT 5000: Descarga parcial (+${insertedCount} nuevos, ${skippedDuplicates} existentes): el paquete superó los límites de extracción (5,000 archivos o 90 MB).`,
                sync_locked_until: null
              })
              .eq('id', req.id);
          } else if (guarded.skippedLocked > 0 || guarded.skippedQuota > 0) {
            await supabase
              .from('sat_download_requests')
              .update({
                estado_solicitud: 'PARCIAL',
                codigo_estado_sat: '5000',
                cfdis_descargados: accumulatedCfdis,
                id_paquete_sat: packageIds.join(','),
                mensaje_sat: `SAT 5000: Descarga parcial (+${insertedCount} nuevos). ${guarded.skippedLocked} omitidos por periodos cerrados y ${guarded.skippedQuota} por cupo mensual.`,
                sync_locked_until: null
              })
              .eq('id', req.id);
          } else {
            await supabase
              .from('sat_download_requests')
              .update({
                estado_solicitud: 'TERMINADA',
                codigo_estado_sat: '5000',
                mensaje_sat:
                  insertedCount > 0 || skippedDuplicates === 0
                    ? `SAT 5000: ${insertedCount} comprobantes descargados e integrados exitosamente.`
                    : `SAT 5000: Paquete procesado; los ${skippedDuplicates} comprobantes ya existían en la Bóveda ADD.`,
                cfdis_descargados: accumulatedCfdis,
                id_paquete_sat: packageIds.join(','),
                sync_locked_until: null
              })
              .eq('id', req.id);
          }
        }
      } catch (reqErr) {
        console.warn(`[SAT Worker] Error procesando solicitud ${req.id_solicitud_sat}:`, reqErr);
        await releaseRequestLock(supabase, [req.id]);
      }
    }
  }

  console.log(`[SAT Worker] Finalizado. Solicitudes procesadas: ${totalProcessed}, Facturas descargadas: ${totalDownloaded}`);
  return { processed: totalProcessed, downloadedCfdis: totalDownloaded, companiesChecked };
}

if (import.meta.main) {
  runSatCronWorker()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[SAT Worker Fatal Error]', err);
      process.exit(1);
    });
}
