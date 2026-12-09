import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { jsonResponse } from '../_shared/admin-edge-auth.ts';
import {
  SITUACION_69B_PRECEDENCE,
  extractXmlTagValue,
  normalizeSat69BSituacion,
  normalizeTotalLiteral,
  normalizeValidacionEfos,
  periodKey,
  pickMostConclusive69B,
  resolveCfdiEffectivePeriod,
  resolveSatTotalLiteral,
  type CanonicalSat69BSituacion
} from './verify-helpers.ts';

export type SatVerifyAction = 'VERIFY_BATCH' | 'CHECK_69B' | 'UPSERT_69B_BATCH';

/**
 * Ítem de VERIFY_BATCH. Solo `cfdiId` es autoritativo: uuid/emisorRfc/receptorRfc/total enviados por el
 * cliente se IGNORAN (se leen de `cfdi_documents`, con `Comprobante@Total` literal de `xml_raw`).
 */
export interface VerifyBatchItemInput {
  cfdiId: string;
  /** @deprecated ignorado por el servidor */
  uuid?: string;
  /** @deprecated ignorado por el servidor */
  emisorRfc?: string;
  /** @deprecated ignorado por el servidor */
  receptorRfc?: string;
  /** @deprecated ignorado por el servidor */
  total?: number;
}

export interface VerifyBatchPayload {
  action?: 'VERIFY_BATCH';
  companyId: string;
  items: VerifyBatchItemInput[];
}

export interface Check69BPayload {
  action: 'CHECK_69B';
  companyId?: string;
  rfcs: string[];
}

export interface Upsert69BRecordInput {
  rfc: string;
  nombre?: string;
  situacion?: string;
  fechaPublicacion?: string | null;
  publicacionDof?: string | null;
}

export interface Upsert69BBatchPayload {
  action: 'UPSERT_69B_BATCH';
  companyId?: string;
  records: Upsert69BRecordInput[];
}

export type SatStatusVerifyPayload = VerifyBatchPayload | Check69BPayload | Upsert69BBatchPayload;

export type Sat69BSituacion = 'PRESUNTO' | 'DEFINITIVO' | 'DESVIRTUADO' | 'SENTENCIA_FAVORABLE';
export { SITUACION_69B_PRECEDENCE };
export type ThirdParty69BStatus = 'LIMPIO' | 'PRESUNTO_EFOS' | 'DEFINITIVO_EFOS' | 'DESVIRTUADO';

const SAT_CONSULTA_URL = 'https://consultaqr.facturaelectronica.sat.gob.mx/ConsultaCFDIService.svc';
const SAT_CONSULTA_ACTION = 'http://tempuri.org/IConsultaCFDIService/Consulta';
const MAX_VERIFY_BATCH_ITEMS = 50;
export const MAX_CHECK_69B_RFCS = 500;
const SAT_REQUEST_TIMEOUT_MS = 7000;
const SAT_BATCH_CONCURRENCY = 5;

function sanitizeCdata(value: string): string {
  return String(value ?? '').replace(/]]>/g, ']]]]><![CDATA[>');
}

/** Construye el sobre SOAP 1.1 para ConsultaCFDIService.svc escapando `&` dentro de CDATA. */
export function buildConsultaCfdiSoapEnvelope(item: {
  emisorRfc: string;
  receptorRfc: string;
  total: number | string;
  uuid: string;
}): string {
  const re = sanitizeCdata(String(item.emisorRfc || '').trim().toUpperCase());
  const rr = sanitizeCdata(String(item.receptorRfc || '').trim().toUpperCase());
  const uuid = sanitizeCdata(String(item.uuid || '').trim().toUpperCase());
  const totalNum = Number(item.total);
  const tt =
    typeof item.total === 'string' && /^\d+(\.\d+)?$/.test(item.total.trim())
      ? normalizeTotalLiteral(item.total.trim())
      : Number.isFinite(totalNum)
        ? totalNum.toFixed(6)
        : '0.000000';
  const expresion = `?re=${re}&rr=${rr}&tt=${tt}&id=${uuid}`;

  return `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tem="http://tempuri.org/">
  <soapenv:Header/>
  <soapenv:Body>
    <tem:Consulta>
      <tem:expresionImpresa><![CDATA[${expresion}]]></tem:expresionImpresa>
    </tem:Consulta>
  </soapenv:Body>
</soapenv:Envelope>`;
}

interface ExistingCfdiRow {
  id: string;
  uuid: string;
  status_sat: string | null;
  poliza_id: string | null;
  emisor_rfc: string | null;
  receptor_rfc: string | null;
  total: number | string | null;
  xml_raw: string | null;
  tipo_comprobante: string | null;
  fecha: string | null;
  fecha_pago: string | null;
  is_foreign_no_cfdi?: boolean | number | null;
  validacion_efos?: string | null;
  es_cancelable?: string | null;
  estatus_cancelacion?: string | null;
}

export interface VerifyBatchItemResult {
  cfdiId: string;
  uuid: string;
  ok: boolean;
  estado: 'Vigente' | 'Cancelado' | string | null;
  statusSat: 'VIGENTE' | 'CANCELADO' | string | null;
  previousStatusSat: string | null;
  estatusCancelacion: string | null;
  codigoEstatus: string | null;
  esCancelable: string | null;
  validacionEfos: string | null;
  polizaId: string | null;
  cancelledWithPoliza: boolean;
  updated: boolean;
  /** true si el mes efectivo del CFDI está cerrado: se consultó al SAT pero NO se mutó `status_sat`. */
  periodLocked?: boolean;
  error?: string;
}

function failedResult(
  cfdiId: string,
  existing: ExistingCfdiRow | undefined,
  extra: Partial<VerifyBatchItemResult>
): VerifyBatchItemResult {
  return {
    cfdiId,
    uuid: String(existing?.uuid || '').trim().toUpperCase(),
    ok: false,
    estado: null,
    statusSat: existing?.status_sat ?? null,
    previousStatusSat: existing?.status_sat ?? null,
    estatusCancelacion: null,
    codigoEstatus: null,
    esCancelable: null,
    validacionEfos: null,
    polizaId: existing?.poliza_id ?? null,
    cancelledWithPoliza: false,
    updated: false,
    ...extra
  };
}

async function verifySingleCfdiItem(params: {
  supabase: SupabaseClient;
  companyId: string;
  cfdiId: string;
  existing: ExistingCfdiRow | undefined;
  lockedPeriods: Set<string>;
}): Promise<VerifyBatchItemResult> {
  const { supabase, companyId, cfdiId, existing, lockedPeriods } = params;

  if (!cfdiId) {
    return failedResult('', undefined, { error: 'Ítem incompleto: se requiere cfdiId' });
  }
  if (!existing) {
    return failedResult(cfdiId, undefined, { error: 'CFDI no encontrado para esta empresa' });
  }

  // Datos autoritativos: SIEMPRE desde cfdi_documents (nunca del cliente).
  const uuid = String(existing.uuid || '').trim().toUpperCase();
  if (Boolean(existing.is_foreign_no_cfdi) || /^(?:EXT|NOCFDI)-/i.test(uuid)) {
    return failedResult(cfdiId, existing, {
      codigoEstatus: 'N - Comprobante sin CFDI / extranjero no verificable ante el SAT.',
      esCancelable: 'No aplica (sin CFDI)',
      estatusCancelacion: 'No aplica',
      validacionEfos: existing.validacion_efos ?? 'NO_VERIFICADO_TIMEOUT_SAT',
      error: 'Comprobante sin CFDI / extranjero: omitido en consulta SOAP del SAT.'
    });
  }
  const emisorRfc = String(existing.emisor_rfc || '').trim().toUpperCase();
  const receptorRfc = String(existing.receptor_rfc || '').trim().toUpperCase();
  if (!uuid || !emisorRfc || !receptorRfc) {
    return failedResult(cfdiId, existing, {
      error: 'CFDI sin uuid/emisor/receptor en cfdi_documents; no se puede consultar al SAT'
    });
  }
  const total = resolveSatTotalLiteral({
    xmlRaw: existing.xml_raw,
    tipoComprobante: existing.tipo_comprobante,
    fallbackTotal: existing.total
  });
  const eff = resolveCfdiEffectivePeriod(existing);
  const periodLocked = eff ? lockedPeriods.has(periodKey(eff.ejercicio, eff.periodo)) : false;

  const soapBody = buildConsultaCfdiSoapEnvelope({ emisorRfc, receptorRfc, total, uuid });
  let xmlText = '';

  try {
    const res = await fetch(SAT_CONSULTA_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml;charset=UTF-8',
        SOAPAction: SAT_CONSULTA_ACTION
      },
      body: soapBody,
      signal: AbortSignal.timeout(SAT_REQUEST_TIMEOUT_MS)
    });

    if (!res.ok) {
      return failedResult(cfdiId, existing, {
        codigoEstatus: `HTTP_${res.status}`,
        error: `El servicio del SAT devolvió HTTP ${res.status}. Estado local conservado sin cambios.`
      });
    }

    xmlText = await res.text();
  } catch (netErr: unknown) {
    const errMsg = netErr instanceof Error ? netErr.message : 'Timeout o error de red con el SAT';
    return failedResult(cfdiId, existing, {
      codigoEstatus: 'N - Error de comunicación o timeout con el SAT',
      error: `Error/timeout de red consultando al SAT (${errMsg}). Estado local conservado sin cambios.`
    });
  }

  const estadoRaw = extractXmlTagValue(xmlText, 'Estado');
  const estatusCancelacion = extractXmlTagValue(xmlText, 'EstatusCancelacion');
  const codigoEstatus = extractXmlTagValue(xmlText, 'CodigoEstatus');
  const esCancelable = extractXmlTagValue(xmlText, 'EsCancelable');
  const rawValidacionEfos = extractXmlTagValue(xmlText, 'ValidacionEFOS');

  const isVigente = Boolean(estadoRaw && /^vigente$/i.test(estadoRaw));
  const isCancelado = Boolean(estadoRaw && /^cancelado$/i.test(estadoRaw));

  if (!isVigente && !isCancelado) {
    return failedResult(cfdiId, existing, {
      estado: estadoRaw,
      estatusCancelacion,
      codigoEstatus,
      esCancelable,
      validacionEfos: rawValidacionEfos ? normalizeValidacionEfos(rawValidacionEfos) : null,
      error: estadoRaw
        ? `SAT respondió estado no concluyente ('${estadoRaw}'). Estado local conservado sin cambios.`
        : 'Respuesta SOAP del SAT sin etiqueta <a:Estado> válida. Estado local conservado sin cambios.'
    });
  }

  const validacionEfos = normalizeValidacionEfos(rawValidacionEfos);

  const newStatusSat: 'VIGENTE' | 'CANCELADO' = isCancelado ? 'CANCELADO' : 'VIGENTE';
  const polizaId = existing.poliza_id ?? null;
  const cancelledWithPoliza = newStatusSat === 'CANCELADO' && Boolean(polizaId);

  if (periodLocked) {
    // Periodo cerrado (period_locks): comparar los 4 campos SAT/EFOS antes de invocar RPC controlada.
    const differs =
      String(existing.status_sat || '').toUpperCase() !== newStatusSat ||
      (existing.validacion_efos ?? null) !== (validacionEfos ?? null) ||
      (existing.es_cancelable ?? null) !== (esCancelable ?? null) ||
      (existing.estatus_cancelacion ?? null) !== (estatusCancelacion ?? null);
    if (differs && typeof supabase.rpc === 'function') {
      try {
        const { error: rpcErr } = await supabase.rpc('sync_cfdi_sat_external_status', {
          p_company_id: companyId,
          p_cfdi_id: cfdiId,
          p_status_sat: newStatusSat,
          p_validacion_efos: validacionEfos,
          p_es_cancelable: esCancelable,
          p_estatus_cancelacion: estatusCancelacion
        });
        if (!rpcErr) {
          return {
            cfdiId,
            uuid,
            ok: true,
            estado: isCancelado ? 'Cancelado' : 'Vigente',
            statusSat: newStatusSat,
            previousStatusSat: existing.status_sat ?? null,
            estatusCancelacion,
            codigoEstatus,
            esCancelable,
            validacionEfos,
            polizaId,
            cancelledWithPoliza,
            updated: true,
            periodLocked: true
          };
        }
      } catch {
        // Fallback seguro si la RPC aún no existe o falla en runtime
      }
    }

    return {
      cfdiId,
      uuid,
      ok: !differs,
      estado: isCancelado ? 'Cancelado' : 'Vigente',
      statusSat: newStatusSat,
      previousStatusSat: existing.status_sat ?? null,
      estatusCancelacion,
      codigoEstatus,
      esCancelable,
      validacionEfos,
      polizaId,
      cancelledWithPoliza,
      updated: false,
      periodLocked: true,
      error: differs
        ? `Periodo ${eff?.periodo}/${eff?.ejercicio} cerrado: el SAT reporta ${newStatusSat} pero el estado local no se modificó.`
        : undefined
    };
  }

  const { error: updErr } = await supabase
    .from('cfdi_documents')
    .update({
      status_sat: newStatusSat,
      validacion_efos: validacionEfos,
      es_cancelable: esCancelable,
      estatus_cancelacion: estatusCancelacion
    })
    .eq('id', cfdiId)
    .eq('company_id', companyId);

  if (updErr) {
    return failedResult(cfdiId, existing, {
      estado: isCancelado ? 'Cancelado' : 'Vigente',
      estatusCancelacion,
      codigoEstatus,
      esCancelable,
      validacionEfos,
      cancelledWithPoliza,
      error: `Error al actualizar cfdi_documents: ${updErr.message}`
    });
  }

  return {
    cfdiId,
    uuid,
    ok: true,
    estado: isCancelado ? 'Cancelado' : 'Vigente',
    statusSat: newStatusSat,
    previousStatusSat: existing.status_sat ?? null,
    estatusCancelacion,
    codigoEstatus,
    esCancelable,
    validacionEfos,
    polizaId,
    cancelledWithPoliza,
    updated: true
  };
}

/** Verifica vigencia de hasta 50 CFDIs ante ConsultaCFDIService.svc del SAT y detecta cancelados con póliza. */
export async function handleVerifyBatch(
  supabase: SupabaseClient,
  payload: VerifyBatchPayload,
  headers: Record<string, string>
): Promise<Response> {
  if (!Array.isArray(payload.items)) {
    return jsonResponse({ ok: false, error: 'items debe ser un arreglo' }, 400, headers);
  }
  if (payload.items.length > MAX_VERIFY_BATCH_ITEMS) {
    return jsonResponse(
      {
        ok: false,
        error: `Máximo ${MAX_VERIFY_BATCH_ITEMS} ítems por llamada en VERIFY_BATCH (recibidos: ${payload.items.length})`
      },
      400,
      headers
    );
  }

  if (payload.items.length === 0) {
    return jsonResponse(
      {
        ok: true,
        action: 'VERIFY_BATCH',
        results: [],
        alerts: [],
        summary: {
          total: 0,
          verified: 0,
          vigentes: 0,
          cancelados: 0,
          errors: 0,
          periodLocked: 0,
          cancelledWithPolizaCount: 0
        }
      },
      200,
      headers
    );
  }

  // Solo cfdiId es autoritativo; se descartan uuid/emisorRfc/receptorRfc/total del cliente.
  const cfdiIds = Array.from(
    new Set(payload.items.map((it) => String(it?.cfdiId || '').trim()).filter(Boolean))
  );

  const existingMap = new Map<string, ExistingCfdiRow>();
  if (cfdiIds.length > 0) {
    const { data: rows, error: fetchErr } = await supabase
      .from('cfdi_documents')
      .select(
        'id, uuid, status_sat, poliza_id, emisor_rfc, receptor_rfc, total, xml_raw, tipo_comprobante, fecha, fecha_pago, is_foreign_no_cfdi, validacion_efos, es_cancelable, estatus_cancelacion'
      )
      .eq('company_id', payload.companyId)
      .in('id', cfdiIds);

    if (fetchErr) {
      return jsonResponse(
        { ok: false, error: `Error consultando cfdi_documents: ${fetchErr.message}` },
        500,
        headers
      );
    }

    for (const row of (rows || []) as ExistingCfdiRow[]) {
      existingMap.set(row.id, row);
    }
  }

  const lockedPeriods = new Set<string>();
  const { data: lockRows, error: lockErr } = await supabase
    .from('period_locks')
    .select('ejercicio, periodo')
    .eq('company_id', payload.companyId)
    .eq('is_locked', true);
  if (lockErr) {
    return jsonResponse(
      { ok: false, error: `Error consultando period_locks: ${lockErr.message}` },
      500,
      headers
    );
  }
  for (const lr of (lockRows || []) as Array<{ ejercicio: number; periodo: number }>) {
    lockedPeriods.add(periodKey(Number(lr.ejercicio), Number(lr.periodo)));
  }

  const results: VerifyBatchItemResult[] = [];
  for (let i = 0; i < cfdiIds.length; i += SAT_BATCH_CONCURRENCY) {
    const chunk = cfdiIds.slice(i, i + SAT_BATCH_CONCURRENCY);
    const chunkResults = await Promise.all(
      chunk.map((cfdiId) =>
        verifySingleCfdiItem({
          supabase,
          companyId: payload.companyId,
          cfdiId,
          existing: existingMap.get(cfdiId),
          lockedPeriods
        })
      )
    );
    results.push(...chunkResults);
  }

  const alerts = results
    .filter((r) => r.cancelledWithPoliza)
    .map((r) => ({
      type: 'CANCELLED_WITH_POLIZA',
      cfdiId: r.cfdiId,
      uuid: r.uuid,
      polizaId: r.polizaId,
      estatusCancelacion: r.estatusCancelacion,
      message: `El CFDI ${r.uuid} aparece CANCELADO ante el SAT pero tiene la póliza contable ${r.polizaId} asociada.`
    }));

  const summary = {
    total: results.length,
    verified: results.filter((r) => r.ok).length,
    vigentes: results.filter((r) => r.ok && r.statusSat === 'VIGENTE').length,
    cancelados: results.filter((r) => r.ok && r.statusSat === 'CANCELADO').length,
    errors: results.filter((r) => !r.ok).length,
    periodLocked: results.filter((r) => r.periodLocked).length,
    cancelledWithPolizaCount: alerts.length
  };

  return jsonResponse(
    {
      ok: true,
      action: 'VERIFY_BATCH',
      results,
      alerts,
      summary
    },
    200,
    headers
  );
}

function normalizeRfc(raw: string): string {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9&Ñ]/g, '');
}

function parseValidEfosSituacion(raw: unknown): {
  situacion: Sat69BSituacion;
  estatus69b: ThirdParty69BStatus;
} | null {
  const upper = String(raw || '').trim().toUpperCase();
  if (!upper) return null;
  if (upper.includes('DEFINITIV')) {
    return { situacion: 'DEFINITIVO', estatus69b: 'DEFINITIVO_EFOS' };
  }
  if (upper.includes('PRESUNT')) {
    return { situacion: 'PRESUNTO', estatus69b: 'PRESUNTO_EFOS' };
  }
  if (upper.includes('DESVIRTUAD')) {
    return { situacion: 'DESVIRTUADO', estatus69b: 'DESVIRTUADO' };
  }
  if (upper.includes('SENTENCIA') || upper.includes('FAVORABLE')) {
    return { situacion: 'SENTENCIA_FAVORABLE', estatus69b: 'LIMPIO' };
  }
  return null;
}

function mapEfosSituacion(raw: unknown): {
  situacion: Sat69BSituacion;
  estatus69b: ThirdParty69BStatus;
} {
  return parseValidEfosSituacion(raw) ?? { situacion: 'PRESUNTO', estatus69b: 'PRESUNTO_EFOS' };
}

/** Consulta RFCs en `public.sat_efos_69b` y sincroniza `third_parties.estatus_69b` de la empresa. */
export async function handleCheck69B(
  supabase: SupabaseClient,
  payload: Check69BPayload,
  headers: Record<string, string>
): Promise<Response> {
  if (payload.companyId !== undefined && typeof payload.companyId !== 'string') {
    return jsonResponse({ ok: false, error: 'companyId inválido' }, 400, headers);
  }
  const normalizedCompanyId = typeof payload.companyId === 'string' ? payload.companyId.trim() : '';

  if (!Array.isArray(payload.rfcs)) {
    return jsonResponse({ ok: false, error: 'rfcs debe ser un arreglo' }, 400, headers);
  }

  const normalizedRfcs = Array.from(
    new Set(payload.rfcs.map(normalizeRfc).filter((rfc) => rfc.length > 0))
  );

  if (normalizedRfcs.length > MAX_CHECK_69B_RFCS) {
    return jsonResponse(
      {
        ok: false,
        error: `Máximo ${MAX_CHECK_69B_RFCS} RFCs por llamada en CHECK_69B (recibidos: ${normalizedRfcs.length})`
      },
      400,
      headers
    );
  }

  if (normalizedRfcs.length === 0) {
    return jsonResponse(
      {
        ok: true,
        action: 'CHECK_69B',
        checkedCount: 0,
        foundCount: 0,
        matches: [],
        updatedThirdPartiesCount: 0,
        updatedThirdParties: []
      },
      200,
      headers
    );
  }

  const efosRows: Array<Record<string, unknown>> = [];
  for (let i = 0; i < normalizedRfcs.length; i += 200) {
    const chunk = normalizedRfcs.slice(i, i + 200);
    const { data, error } = await supabase
      .from('sat_efos_69b')
      .select('*')
      .in('rfc', chunk);

    if (error) {
      return jsonResponse(
        { ok: false, error: `Error consultando sat_efos_69b: ${error.message}` },
        500,
        headers
      );
    }
    if (data) efosRows.push(...(data as Array<Record<string, unknown>>));
  }

  const matches: Array<{
    rfc: string;
    nombre: string | null;
    situacion: Sat69BSituacion;
    estatus69b: ThirdParty69BStatus;
    fechaOficio: string | null;
    publicacionDof: string | null;
  }> = [];

  const rfcsByThirdPartyStatus = new Map<ThirdParty69BStatus, string[]>();
  const seenMatchRfcs = new Set<string>();

  const bestByRfc = new Map<
    string,
    { situacion: CanonicalSat69BSituacion; publicacionDof: string | null; row: Record<string, unknown> }
  >();
  for (const row of efosRows) {
    const rfc = normalizeRfc(String(row.rfc ?? ''));
    if (!rfc) continue;
    const prev = bestByRfc.get(rfc);
    const situacion = normalizeSat69BSituacion(row.situacion ?? row.estatus ?? row.status) ?? 'PRESUNTO';
    const publicacionDof = (row.fecha_publicacion ?? row.publicacion_dof ?? row.fecha_publicacion_dof ?? null) as
      | string
      | null;
    const winner = pickMostConclusive69B(prev, { situacion, publicacionDof, row });
    bestByRfc.set(rfc, winner);
  }

  for (const { row } of bestByRfc.values()) {
    const rfc = normalizeRfc(String(row.rfc ?? ''));
    if (!rfc || seenMatchRfcs.has(rfc)) continue;
    seenMatchRfcs.add(rfc);

    const { situacion, estatus69b } = mapEfosSituacion(row.situacion ?? row.estatus ?? row.status);
    matches.push({
      rfc,
      nombre: (row.nombre ?? row.razon_social ?? row.contribuyente ?? null) as string | null,
      situacion,
      estatus69b,
      fechaOficio: (row.fecha_oficio ?? row.numero_oficio ?? null) as string | null,
      publicacionDof: (row.fecha_publicacion ?? row.publicacion_dof ?? row.fecha_publicacion_dof ?? null) as string | null
    });

    const list = rfcsByThirdPartyStatus.get(estatus69b) ?? [];
    list.push(rfc);
    rfcsByThirdPartyStatus.set(estatus69b, list);
  }

  const updatedThirdParties: Array<{ id: string; rfc: string; estatus69b: string }> = [];
  const nowIso = new Date().toISOString();

  if (normalizedCompanyId) {
    for (const [estatus69b, rfcsForStatus] of rfcsByThirdPartyStatus.entries()) {
      const { data: updatedRows, error: updErr } = await supabase
        .from('third_parties')
        .update({ estatus_69b: estatus69b, updated_at: nowIso })
        .eq('company_id', normalizedCompanyId)
        .in('rfc', rfcsForStatus)
        .select('id, rfc, estatus_69b');

      if (updErr) {
        return jsonResponse(
          { ok: false, error: `Error actualizando third_parties: ${updErr.message}` },
          500,
          headers
        );
      }

      for (const row of updatedRows || []) {
        updatedThirdParties.push({
          id: String(row.id),
          rfc: String(row.rfc),
          estatus69b: String(row.estatus_69b)
        });
      }
    }
  }

  return jsonResponse(
    {
      ok: true,
      action: 'CHECK_69B',
      checkedCount: normalizedRfcs.length,
      foundCount: matches.length,
      matches,
      updatedThirdPartiesCount: updatedThirdParties.length,
      updatedThirdParties
    },
    200,
    headers
  );
}

const MAX_UPSERT_69B_BATCH = 1500;
const RFC_69B_REGEX = /^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/;

/** Inserta/actualiza un lote del padrón oficial 69-B en `public.sat_efos_69b` con privilegios service_role. */
export async function handleUpsert69BBatch(
  supabase: SupabaseClient,
  payload: Upsert69BBatchPayload,
  headers: Record<string, string>
): Promise<Response> {
  if (!Array.isArray(payload.records)) {
    return jsonResponse({ ok: false, error: 'records debe ser un arreglo' }, 400, headers);
  }
  if (payload.records.length > MAX_UPSERT_69B_BATCH) {
    return jsonResponse(
      {
        ok: false,
        error: `Máximo ${MAX_UPSERT_69B_BATCH} registros por lote en UPSERT_69B_BATCH (recibidos: ${payload.records.length})`
      },
      400,
      headers
    );
  }

  const nowIso = new Date().toISOString();
  interface Deduped69BEntry {
    rfc: string;
    nombre: string;
    situacion: Sat69BSituacion;
    canonicalSituacion: CanonicalSat69BSituacion;
    publicacionDof: string | null;
    fecha_publicacion: string | null;
    updated_at: string;
  }
  const deduped = new Map<string, Deduped69BEntry>();

  for (const raw of payload.records) {
    const rfc = normalizeRfc(raw?.rfc || '');
    if (!RFC_69B_REGEX.test(rfc)) continue;
    const parsed = parseValidEfosSituacion(raw?.situacion);
    const canonicalSituacion = normalizeSat69BSituacion(raw?.situacion);
    if (!parsed || !canonicalSituacion) continue;
    const rawFechaPub = raw?.fechaPublicacion ?? raw?.publicacionDof ?? null;
    const fechaPub = rawFechaPub ? String(rawFechaPub).trim().slice(0, 60) : null;
    const prev = deduped.get(rfc);
    const candidate: Omit<Deduped69BEntry, 'situacion'> & {
      situacion: CanonicalSat69BSituacion;
      dbSituacion: Sat69BSituacion;
    } = {
      rfc,
      nombre: String(raw?.nombre || '').trim().slice(0, 300),
      situacion: canonicalSituacion,
      dbSituacion: parsed.situacion,
      canonicalSituacion,
      publicacionDof: fechaPub,
      fecha_publicacion: fechaPub,
      updated_at: nowIso
    };
    const prevItem = prev
      ? { ...prev, situacion: prev.canonicalSituacion, dbSituacion: prev.situacion }
      : undefined;
    const winner = pickMostConclusive69B(prevItem, candidate);
    deduped.set(rfc, {
      rfc,
      nombre: winner.nombre || prev?.nombre || '',
      situacion: winner.dbSituacion,
      canonicalSituacion: winner.canonicalSituacion,
      publicacionDof: winner.publicacionDof ?? prev?.publicacionDof ?? null,
      fecha_publicacion: winner.fecha_publicacion ?? prev?.fecha_publicacion ?? null,
      updated_at: nowIso
    });
  }

  let rows = Array.from(deduped.values()).map((entry) => ({
    rfc: entry.rfc,
    nombre: entry.nombre,
    situacion: entry.situacion,
    fecha_publicacion: entry.fecha_publicacion,
    updated_at: entry.updated_at,
    _canonicalSituacion: entry.canonicalSituacion
  }));

  // Un estatus viejo/menos conclusivo no puede pisar uno más reciente o conclusivo (precedencia por fecha DOF).
  let skippedConclusiveCount = 0;
  if (rows.length > 0) {
    const existingByRfc = new Map<string, { situacion: CanonicalSat69BSituacion; publicacionDof: string | null }>();
    for (let i = 0; i < rows.length; i += 200) {
      const rfcChunk = rows.slice(i, i + 200).map((r) => r.rfc);
      const { data: existingRows, error: exErr } = await supabase
        .from('sat_efos_69b')
        .select('rfc, situacion, fecha_publicacion')
        .in('rfc', rfcChunk);
      if (exErr) {
        return jsonResponse(
          { ok: false, error: `Error consultando padrón 69-B existente: ${exErr.message}` },
          500,
          headers
        );
      }
      for (const ex of (existingRows || []) as Array<{
        rfc: string;
        situacion: string | null;
        fecha_publicacion?: string | null;
      }>) {
        const canonical = normalizeSat69BSituacion(ex.situacion);
        if (canonical) {
          existingByRfc.set(normalizeRfc(ex.rfc), {
            situacion: canonical,
            publicacionDof: ex.fecha_publicacion ?? null
          });
        }
      }
    }
    const kept = rows.filter((r) => {
      const existing = existingByRfc.get(r.rfc);
      if (!existing) return true;
      const incoming = { situacion: r._canonicalSituacion, publicacionDof: r.fecha_publicacion };
      const winner = pickMostConclusive69B(existing, incoming, { tie: 'next' });
      return winner === incoming;
    });
    skippedConclusiveCount = rows.length - kept.length;
    rows = kept;
  }
  const dbRows = rows.map(({ _canonicalSituacion: _drop, ...dbRow }) => dbRow);

  if (dbRows.length === 0) {
    return jsonResponse(
      { ok: true, action: 'UPSERT_69B_BATCH', upsertedCount: 0, skippedConclusiveCount },
      200,
      headers
    );
  }

  for (let i = 0; i < dbRows.length; i += 500) {
    const chunk = dbRows.slice(i, i + 500);
    const { error } = await supabase.from('sat_efos_69b').upsert(chunk, { onConflict: 'rfc' });
    if (error) {
      return jsonResponse(
        { ok: false, error: `Error guardando padrón 69-B en sat_efos_69b: ${error.message}` },
        500,
        headers
      );
    }
  }

  return jsonResponse(
    {
      ok: true,
      action: 'UPSERT_69B_BATCH',
      upsertedCount: dbRows.length,
      skippedConclusiveCount
    },
    200,
    headers
  );
}
