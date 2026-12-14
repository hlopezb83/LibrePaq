import { existingInvoices } from './query-rows.ts';
import { lockedPeriods as readLockedPeriods } from '../_shared/query-rows.ts';
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import {
  buildConsultaCfdiSoapEnvelope,
  failedVerifyResult,
  normalizeValidacionEfos,
  parseSatStatusSoapResponse,
  periodKey,
  resolveCfdiEffectivePeriod,
  resolveSatTotalLiteral,
  type ExistingCfdiRow,
  type VerifyBatchItemInput,
  type VerifyBatchItemResult,
  type VerifyBatchPayload,
  type VerifyBatchServiceResult
} from './verify-helpers.ts';

export {
  buildConsultaCfdiSoapEnvelope,
  type VerifyBatchItemInput,
  type VerifyBatchItemResult,
  type VerifyBatchPayload,
  type VerifyBatchServiceResult
};

const SAT_CONSULTA_URL = 'https://consultaqr.facturaelectronica.sat.gob.mx/ConsultaCFDIService.svc';
const SAT_CONSULTA_ACTION = 'http://tempuri.org/IConsultaCFDIService/Consulta';
const MAX_VERIFY_BATCH_ITEMS = 50;
const SAT_REQUEST_TIMEOUT_MS = 7000;
const SAT_BATCH_CONCURRENCY = 5;

async function verifySingleCfdiItem(params: {
  supabase: SupabaseClient;
  companyId: string;
  cfdiId: string;
  existing: ExistingCfdiRow | undefined;
  lockedPeriods: Set<string>;
}): Promise<VerifyBatchItemResult> {
  const { supabase, companyId, cfdiId, existing, lockedPeriods } = params;

  if (!cfdiId) return failedVerifyResult('', undefined, { error: 'Ítem incompleto: se requiere cfdiId' });
  if (!existing) return failedVerifyResult(cfdiId, undefined, { error: 'CFDI no encontrado para esta empresa' });

  const uuid = String(existing.uuid || '').trim().toUpperCase();
  if (Boolean(existing.is_foreign_no_cfdi) || /^(?:EXT|NOCFDI)-/i.test(uuid)) {
    return failedVerifyResult(cfdiId, existing, {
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
    return failedVerifyResult(cfdiId, existing, {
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
      headers: { 'Content-Type': 'text/xml;charset=UTF-8', SOAPAction: SAT_CONSULTA_ACTION },
      body: soapBody,
      signal: AbortSignal.timeout(SAT_REQUEST_TIMEOUT_MS)
    });
    if (!res.ok) {
      return failedVerifyResult(cfdiId, existing, {
        codigoEstatus: `HTTP_${res.status}`,
        error: `El servicio del SAT devolvió HTTP ${res.status}. Estado local conservado sin cambios.`
      });
    }
    xmlText = await res.text();
  } catch (netErr: unknown) {
    const errMsg = netErr instanceof Error ? netErr.message : 'Timeout o error de red con el SAT';
    return failedVerifyResult(cfdiId, existing, {
      codigoEstatus: 'N - Error de comunicación o timeout con el SAT',
      error: `Error/timeout de red consultando al SAT (${errMsg}). Estado local conservado sin cambios.`
    });
  }

  const parsedSoap = parseSatStatusSoapResponse(xmlText);
  if (parsedSoap.fault) {
    const detail = parsedSoap.fault.message || parsedSoap.fault.code || 'SOAP Fault del SAT';
    return failedVerifyResult(cfdiId, existing, {
      codigoEstatus: parsedSoap.fault.code ?? 'SOAP_FAULT',
      error: `El SAT devolvió una falla SOAP (${detail}). Estado local conservado sin cambios.`
    });
  }

  const { estado: estadoRaw, estatusCancelacion, codigoEstatus, esCancelable, validacionEfosRaw } = parsedSoap;
  const isVigente = Boolean(estadoRaw && /^vigente$/i.test(estadoRaw));
  const isCancelado = Boolean(estadoRaw && /^cancelado$/i.test(estadoRaw));

  if (!isVigente && !isCancelado) {
    return failedVerifyResult(cfdiId, existing, {
      estado: estadoRaw,
      estatusCancelacion,
      codigoEstatus,
      esCancelable,
      validacionEfos: validacionEfosRaw ? normalizeValidacionEfos(validacionEfosRaw) : null,
      error: estadoRaw
        ? `SAT respondió estado no concluyente ('${estadoRaw}'). Estado local conservado sin cambios.`
        : 'Respuesta SOAP del SAT sin etiqueta <a:Estado> válida. Estado local conservado sin cambios.'
    });
  }

  const validacionEfos = normalizeValidacionEfos(validacionEfosRaw);
  const newStatusSat: 'VIGENTE' | 'CANCELADO' = isCancelado ? 'CANCELADO' : 'VIGENTE';
  const polizaId = existing.poliza_id ?? null;
  const cancelledWithPoliza = newStatusSat === 'CANCELADO' && Boolean(polizaId);
  const estadoLabel = isCancelado ? 'Cancelado' : 'Vigente';

  if (periodLocked) {
    const differs =
      String(existing.status_sat || '').toUpperCase() !== newStatusSat ||
      (existing.validacion_efos ?? null) !== (validacionEfos ?? null) ||
      (existing.es_cancelable ?? null) !== (esCancelable ?? null) ||
      (existing.estatus_cancelacion ?? null) !== (estatusCancelacion ?? null);
    if (differs && typeof supabase.rpc === 'function') {
      try {
        const { error: rpcErr } = await supabase.rpc('sync_cfdi_sat_external_status', {
          p_company_id: companyId, p_cfdi_id: cfdiId, p_status_sat: newStatusSat,
          p_validacion_efos: validacionEfos, p_es_cancelable: esCancelable, p_estatus_cancelacion: estatusCancelacion
        });
        if (!rpcErr) {
          return {
            cfdiId, uuid, ok: true, estado: estadoLabel, statusSat: newStatusSat,
            previousStatusSat: existing.status_sat ?? null, estatusCancelacion, codigoEstatus,
            esCancelable, validacionEfos, polizaId, cancelledWithPoliza, updated: true, periodLocked: true
          };
        }
      } catch {
        // Fallback seguro si la RPC aún no existe o falla en runtime
      }
    }
    return {
      cfdiId, uuid, ok: !differs, estado: estadoLabel, statusSat: newStatusSat,
      previousStatusSat: existing.status_sat ?? null, estatusCancelacion, codigoEstatus,
      esCancelable, validacionEfos, polizaId, cancelledWithPoliza, updated: false, periodLocked: true,
      error: differs
        ? `Periodo ${eff?.periodo}/${eff?.ejercicio} cerrado: el SAT reporta ${newStatusSat} pero el estado local no se modificó.`
        : undefined
    };
  }

  const { error: updErr } = await supabase
    .from('cfdi_documents')
    .update({ status_sat: newStatusSat, validacion_efos: validacionEfos, es_cancelable: esCancelable, estatus_cancelacion: estatusCancelacion })
    .eq('id', cfdiId)
    .eq('company_id', companyId);

  if (updErr) {
    return failedVerifyResult(cfdiId, existing, {
      estado: estadoLabel, estatusCancelacion, codigoEstatus, esCancelable, validacionEfos,
      cancelledWithPoliza, error: `Error al actualizar cfdi_documents: ${updErr.message}`
    });
  }

  return {
    cfdiId, uuid, ok: true, estado: estadoLabel, statusSat: newStatusSat,
    previousStatusSat: existing.status_sat ?? null, estatusCancelacion, codigoEstatus,
    esCancelable, validacionEfos, polizaId, cancelledWithPoliza, updated: true
  };
}

/** Verifica vigencia de hasta 50 CFDIs ante ConsultaCFDIService.svc del SAT y detecta cancelados con póliza. */
export async function verifyCfdiBatch(
  supabase: SupabaseClient,
  payload: VerifyBatchPayload
): Promise<VerifyBatchServiceResult> {
  if (!Array.isArray(payload.items)) {
    return { ok: false, status: 400, error: 'items debe ser un arreglo' };
  }
  if (payload.items.length > MAX_VERIFY_BATCH_ITEMS) {
    return {
      ok: false,
      status: 400,
      error: `Máximo ${MAX_VERIFY_BATCH_ITEMS} ítems por llamada en VERIFY_BATCH (recibidos: ${payload.items.length})`
    };
  }
  if (payload.items.length === 0) {
    return {
      ok: true, status: 200, action: 'VERIFY_BATCH', results: [], alerts: [],
      summary: { total: 0, verified: 0, vigentes: 0, cancelados: 0, errors: 0, periodLocked: 0, cancelledWithPolizaCount: 0 }
    };
  }

  const cfdiIds = Array.from(new Set(payload.items.map((it) => String(it?.cfdiId || '').trim()).filter(Boolean)));
  const existingMap = new Map<string, ExistingCfdiRow>();
  if (cfdiIds.length > 0) {
    const { data: rows, error: fetchErr } = await supabase
      .from('cfdi_documents')
      .select('id, uuid, status_sat, poliza_id, emisor_rfc, receptor_rfc, total, xml_raw, tipo_comprobante, fecha, fecha_pago, is_foreign_no_cfdi, validacion_efos, es_cancelable, estatus_cancelacion')
      .eq('company_id', payload.companyId)
      .in('id', cfdiIds);
    if (fetchErr) return { ok: false, status: 500, error: `Error consultando cfdi_documents: ${fetchErr.message}` };
    for (const row of existingInvoices(rows)) existingMap.set(row.id, row);
  }

  const lockedPeriods = new Set<string>();
  const { data: lockRows, error: lockErr } = await supabase
    .from('period_locks')
    .select('ejercicio, periodo')
    .eq('company_id', payload.companyId)
    .eq('is_locked', true);
  if (lockErr) return { ok: false, status: 500, error: `Error consultando period_locks: ${lockErr.message}` };
  for (const lr of readLockedPeriods(lockRows)) {
    lockedPeriods.add(periodKey(Number(lr.ejercicio), Number(lr.periodo)));
  }

  const results: VerifyBatchItemResult[] = [];
  for (let i = 0; i < cfdiIds.length; i += SAT_BATCH_CONCURRENCY) {
    const chunk = cfdiIds.slice(i, i + SAT_BATCH_CONCURRENCY);
    const chunkResults = await Promise.all(
      chunk.map((cfdiId) =>
        verifySingleCfdiItem({ supabase, companyId: payload.companyId, cfdiId, existing: existingMap.get(cfdiId), lockedPeriods })
      )
    );
    results.push(...chunkResults);
  }

  const alerts = results
    .filter((r) => r.cancelledWithPoliza)
    .map((r) => ({
      type: 'CANCELLED_WITH_POLIZA' as const,
      cfdiId: r.cfdiId, uuid: r.uuid, polizaId: r.polizaId, estatusCancelacion: r.estatusCancelacion,
      message: `El CFDI ${r.uuid} aparece CANCELADO ante el SAT pero tiene la póliza contable ${r.polizaId} asociada.`
    }));

  return {
    ok: true, status: 200, action: 'VERIFY_BATCH', results, alerts,
    summary: {
      total: results.length,
      verified: results.filter((r) => r.ok).length,
      vigentes: results.filter((r) => r.ok && r.statusSat === 'VIGENTE').length,
      cancelados: results.filter((r) => r.ok && r.statusSat === 'CANCELADO').length,
      errors: results.filter((r) => !r.ok).length,
      periodLocked: results.filter((r) => r.periodLocked).length,
      cancelledWithPolizaCount: alerts.length
    }
  };
}
