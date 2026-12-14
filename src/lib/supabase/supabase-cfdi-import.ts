import type { parseCfdiXmlString } from '../../shared/cfdi-xml';

type ParsedCfdiXml = ReturnType<typeof parseCfdiXmlString>;

export function buildParsedCfdiInsertRow(
  id: string,
  companyId: string,
  parsed: ParsedCfdiXml,
  direction: 'EMITIDO' | 'RECIBIDO',
  xmlRaw: string
) {
  return {
    id,
    company_id: companyId,
    uuid: parsed.uuid,
    fecha: parsed.fecha,
    fecha_pago: parsed.fechaPago ?? null,
    tipo_comprobante: parsed.tipoComprobante,
    direction,
    serie: parsed.serie || '',
    folio: parsed.folio || '',
    emisor_rfc: parsed.emisorRfc || 'XAXX010101000',
    emisor_nombre: parsed.emisorNombre || 'Empresa Emisora',
    receptor_rfc: parsed.receptorRfc || 'XAXX010101000',
    receptor_nombre: parsed.receptorNombre || 'Cliente General',
    concepto_principal: parsed.conceptoPrincipal || 'Factura general',
    clave_prod_serv: parsed.claveProdServ || '01010101',
    moneda: parsed.moneda || 'MXN',
    tipo_cambio: parsed.tipoCambio ?? 1,
    subtotal: parsed.subtotal ?? 0,
    descuento: parsed.descuento ?? 0,
    iva_trasladado: parsed.ivaTrasladado ?? 0,
    isr_retenido: parsed.isrRetenido ?? 0,
    iva_retenido: parsed.ivaRetenido ?? 0,
    total: parsed.total ?? (parsed.subtotal ?? 0) * 1.16,
    metodo_pago: parsed.metodoPago || 'PUE',
    forma_pago: parsed.formaPago || '03',
    uso_cfdi: parsed.usoCfdi || 'G03',
    uuid_relacionado: parsed.uuidRelacionado || null,
    status_sat: 'VIGENTE',
    tax_breakdown: parsed.taxBreakdown ?? null,
    related_docs: parsed.relatedDocs ?? null,
    exportacion: parsed.exportacion ?? null,
    informacion_global: parsed.informacionGlobal ?? null,
    carta_porte: parsed.cartaPorte ?? null,
    tipo_cambio_invalido: Boolean(parsed.tipoCambioInvalido),
    xml_raw: xmlRaw
  };
}
