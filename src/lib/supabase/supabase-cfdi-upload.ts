import { supabase, getRequiredSupabase } from '../supabase';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import type { ForeignNoCfdiPayload } from '../../shared/cfdi-xml-foreign';
import { getTodayLocalIso } from '../../shared/date-utils';
import { isCfdiBelongingToCompany } from '../../shared/xml-utils';
import type { CfdiDocument } from '../../shared/types';
import { assertSupabasePeriodOpen } from './supabase-polizas';
import { insertForeignNoCfdiWithClient, mapSupabaseCfdi } from './supabase-cfdi-mappers';
import { resolveCfdiEffectivePeriod } from './supabase-cfdi-list';

export async function readCompanyForCfdi(companyId: string, requireRfc: boolean) {
  const { data, error } = await getRequiredSupabase()
    .from('companies')
    .select('rfc, name')
    .eq('id', companyId)
    .maybeSingle();
  if (error || !data) throw new Error('No se pudo verificar la empresa. Revisa tu acceso e intenta de nuevo.');
  const rfc = (data.rfc ?? '').trim().toUpperCase();
  if (requireRfc && !rfc) {
    throw new Error('Registra el RFC de la empresa antes de cargar archivos XML.');
  }
  return { rfc, name: data.name || 'Mi Empresa' };
}

export const cfdiUpload = {
  async uploadCfdi(
    payload:
      | {
          companyId: string; xmlRaw?: string; tipoComprobante?: 'I' | 'E' | 'P' | 'N'; direction?: 'EMITIDO' | 'RECIBIDO';
          counterpartyRfc?: string; counterpartyName?: string; conceptoPrincipal?: string; subtotal?: number;
          isrRetenido?: number; ivaRetenido?: number; metodoPago?: 'PUE' | 'PPD'; uuidRelacionado?: string | null;
          fecha?: string; isForeignNoCfdi?: false;
        }
      | ForeignNoCfdiPayload
  ): Promise<CfdiDocument> {
    if (!supabase) throw new Error('Supabase no disponible');
    const xmlString = 'xmlRaw' in payload ? payload.xmlRaw || '' : '';
    const company = await readCompanyForCfdi(payload.companyId, Boolean(xmlString));
    if (payload.isForeignNoCfdi) {
      return insertForeignNoCfdiWithClient(supabase, payload, company);
    }
    const companyRfc = company.rfc;
    const parsed = xmlString ? parseCfdiXmlString(xmlString, { requireStamp: true }) : null;
    const uuid = (parsed?.uuid || crypto.randomUUID()).toUpperCase();

    const { data: existingDup, error: dupErr } = await supabase
      .from('cfdi_documents')
      .select('id')
      .eq('company_id', payload.companyId)
      .eq('uuid', uuid)
      .maybeSingle();
    if (dupErr) throw new Error(dupErr.message);
    if (existingDup) {
      throw new Error(`DUPLICATE_CFDI: El comprobante con UUID ${uuid} ya existe en la Bóveda ADD.`);
    }

    const id = `cfdi_${crypto.randomUUID().slice(0, 12)}`;
    if (parsed && !isCfdiBelongingToCompany(parsed, companyRfc)) {
      throw new Error(
        `CFDI_RFC_MISMATCH: El comprobante ${uuid} (${parsed.emisorRfc} → ${parsed.receptorRfc}) no pertenece al RFC de esta empresa (${companyRfc}).`
      );
    }
    const effPeriod = resolveCfdiEffectivePeriod({
      tipoComprobante: parsed?.tipoComprobante || payload.tipoComprobante || 'I',
      fechaPago: parsed?.fechaPago ?? null,
      fecha: parsed?.fecha || payload.fecha || getTodayLocalIso()
    });
    if (effPeriod) await assertSupabasePeriodOpen(payload.companyId, effPeriod.ejercicio, effPeriod.periodo, undefined, 'document');
    const direction: 'EMITIDO' | 'RECIBIDO' =
      parsed && companyRfc
        ? parsed.emisorRfc.trim().toUpperCase() === companyRfc
          ? 'EMITIDO'
          : 'RECIBIDO'
        : payload.direction || 'EMITIDO';
    const simSub = payload.subtotal || 0;
    const simIva = Math.round(simSub * 16) / 100;
    const simTotal = Math.max(
      0,
      Math.round((simSub + simIva - (payload.isrRetenido || 0) - (payload.ivaRetenido || 0)) * 100) / 100
    );

    const { data, error } = await supabase
      .from('cfdi_documents')
      .insert({
        id, company_id: payload.companyId, uuid,
        fecha: parsed?.fecha || payload.fecha || getTodayLocalIso(), fecha_pago: parsed?.fechaPago ?? null,
        tipo_comprobante: parsed?.tipoComprobante || payload.tipoComprobante || 'I', direction,
        serie: parsed?.serie || '', folio: parsed?.folio || '',
        emisor_rfc: parsed?.emisorRfc || (direction === 'EMITIDO' ? companyRfc || 'XAXX010101000' : payload.counterpartyRfc || 'XAXX010101000'),
        emisor_nombre: parsed?.emisorNombre || 'Empresa Emisora',
        receptor_rfc: parsed?.receptorRfc || (direction === 'RECIBIDO' ? companyRfc || 'XAXX010101000' : payload.counterpartyRfc || 'XAXX010101000'),
        receptor_nombre: parsed?.receptorNombre || payload.counterpartyName || 'Cliente General',
        concepto_principal: parsed?.conceptoPrincipal || payload.conceptoPrincipal || 'Factura general',
        clave_prod_serv: parsed?.claveProdServ || '01010101', moneda: parsed?.moneda || 'MXN',
        tipo_cambio: parsed?.tipoCambio || 1, subtotal: parsed?.subtotal ?? simSub,
        descuento: parsed?.descuento || 0, iva_trasladado: parsed?.ivaTrasladado ?? simIva,
        isr_retenido: parsed?.isrRetenido ?? (payload.isrRetenido || 0),
        iva_retenido: parsed?.ivaRetenido ?? (payload.ivaRetenido || 0),
        total: parsed?.total ?? simTotal, metodo_pago: parsed?.metodoPago || payload.metodoPago || 'PUE',
        forma_pago: parsed?.formaPago || '03', uso_cfdi: parsed?.usoCfdi || 'G03',
        uuid_relacionado: parsed?.uuidRelacionado || payload.uuidRelacionado || null,
        status_sat: 'VIGENTE', tax_breakdown: parsed?.taxBreakdown ?? null,
        related_docs: parsed?.relatedDocs ?? null, exportacion: parsed?.exportacion ?? null,
        informacion_global: parsed?.informacionGlobal ?? null, carta_porte: parsed?.cartaPorte ?? null,
        tipo_cambio_invalido: Boolean(parsed?.tipoCambioInvalido), xml_raw: xmlString
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return mapSupabaseCfdi(data);
  },
};
