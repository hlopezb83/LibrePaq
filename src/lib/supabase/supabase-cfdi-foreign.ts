import { usesReview } from '../bank-review';
import { parseCalendarDate } from '../../shared/date-utils';
import { normalizeForeignNoCfdiRecord, type ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import { assertSupabasePeriodOpen } from './supabase-polizas-mappers';
import type { CfdiDocument } from '../../shared/types';
import { mapSupabaseCfdi } from './supabase-cfdi-document';

async function computeDeterministicForeignHash(seed: string): Promise<string> {
  const bytes = new TextEncoder().encode(seed);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

/** Inserta en Supabase un Comprobante Extranjero o Gasto Sin CFDI sin UUID SAT apócrifo y enlaza proveedor DIOT 05. */
export async function insertForeignNoCfdiWithClient(
  client: import('@supabase/supabase-js').SupabaseClient,
  payload: ForeignNoCfdiPayload,
  company: { rfc?: string | null; name?: string | null }
): Promise<CfdiDocument> {
  const pilot2027 = await usesReview(payload.companyId);
  if (pilot2027 && payload.mode !== 'GASTO_SIN_CFDI' &&
    (!payload.taxId?.trim() || !payload.numFactExt?.trim() || !/^[A-Z]{3}$/.test(payload.country?.trim().toUpperCase() ?? '')
      || payload.country?.trim().toUpperCase() === 'MEX')) throw Error('Revisa folio, país y Tax ID del proveedor.');
  const norm = normalizeForeignNoCfdiRecord(payload, company);
  const { year, month } = parseCalendarDate(norm.fecha);
  await assertSupabasePeriodOpen(payload.companyId, year, month, client, 'document');

  const hashSeed = [
    payload.companyId,
    norm.mode,
    norm.fecha,
    norm.emisorRfc,
    norm.emisorNombre,
    norm.conceptoPrincipal,
    norm.moneda,
    norm.subtotal.toFixed(2),
    norm.total.toFixed(2),
    payload.numFactExt?.trim() || ''
  ].join('|');
  const hashHex = await computeDeterministicForeignHash(hashSeed);
  const prefix = norm.mode === 'EXTRANJERO' ? 'EXT' : 'NOCFDI';
  const datePart = norm.fecha.replace(/[^0-9]/g, '').slice(0, 8);
  const deterministicUuid = payload.numFactExt?.trim()
    ? norm.uuid
    : `${prefix}-${datePart}-${hashHex.slice(0, 12)}`;
  const { data: existingDup, error: dupErr } = await client
    .from('cfdi_documents')
    .select('id')
    .eq('company_id', payload.companyId)
    .eq('uuid', deterministicUuid)
    .maybeSingle();
  if (dupErr) throw new Error(dupErr.message);
  if (existingDup) {
    throw new Error(`DUPLICATE_CFDI_UUID: El comprobante con identificador ${deterministicUuid} ya existe en la Bóveda ADD.`);
  }
  const id = `cfdi_${hashHex.slice(0, 12).toLowerCase()}`;
  const { data, error } = await client
    .from('cfdi_documents')
    .insert({
      id,
      company_id: payload.companyId,
      uuid: deterministicUuid,
      fecha: norm.fecha,
      fecha_pago: null,
      tipo_comprobante: norm.tipoComprobante,
      direction: norm.direction,
      serie: norm.serie,
      folio: norm.folio,
      emisor_rfc: norm.emisorRfc,
      emisor_nombre: norm.emisorNombre,
      receptor_rfc: norm.receptorRfc,
      receptor_nombre: norm.receptorNombre,
      concepto_principal: norm.conceptoPrincipal,
      clave_prod_serv: norm.claveProdServ,
      moneda: norm.moneda,
      tipo_cambio: norm.tipoCambio,
      subtotal: norm.subtotal,
      descuento: 0,
      iva_trasladado: norm.ivaTrasladado,
      isr_retenido: norm.isrRetenido,
      iva_retenido: norm.ivaRetenido,
      total: norm.total,
      metodo_pago: norm.metodoPago,
      forma_pago: norm.formaPago,
      uso_cfdi: norm.usoCfdi,
      uuid_relacionado: null,
      status_sat: 'VIGENTE',
      ...(pilot2027 ? {review_origin:{country:norm.country,taxId:norm.taxId,mode:norm.mode},deductible_pct:null} : {deductible_pct:norm.deductiblePct}),
      is_foreign_no_cfdi: true,
      tax_breakdown: norm.taxBreakdown,
      related_docs: null,
      xml_raw: ''
    })
    .select()
    .single();
  if (error) {
    if (error.code === '23505') throw new Error(`DUPLICATE_CFDI_UUID: El comprobante con identificador ${deterministicUuid} ya existe en la Bóveda ADD.`);
    throw new Error(error.message);
  }

  if (norm.mode === 'EXTRANJERO' && norm.direction === 'RECIBIDO' && norm.emisorNombre) {
    try {
      const { data: existingTp } = await client
        .from('third_parties')
        .select('id')
        .eq('company_id', payload.companyId)
        .eq('rfc', norm.emisorRfc)
        .eq('nombre', norm.emisorNombre)
        .maybeSingle();
      if (!existingTp) {
        await client.from('third_parties').insert({
          id: `tp_${crypto.randomUUID().slice(0, 12)}`,
          company_id: payload.companyId,
          rfc: norm.emisorRfc,
          nombre: norm.emisorNombre,
          rol: 'PROVEEDOR',
          cuenta_operacion_code: '601-01-003',
          cuenta_contrapartida_code: '201-01-099',
          tipo_tercero_diot: '05',
          tipo_operacion_diot: norm.tipoOperacionDiot,
          tasa_iva_default: 0,
          estatus_69b: 'LIMPIO',
          id_fiscal: norm.taxId || null,
          pais: norm.country || null,
          ...(!pilot2027 && { deductible_pct: norm.deductiblePct }),
          updated_at: new Date().toISOString()
        });
      }
    } catch {
      // No bloquear el registro si el alta automática de tercero falla por índice
    }
  }
  return mapSupabaseCfdi(data);
}
