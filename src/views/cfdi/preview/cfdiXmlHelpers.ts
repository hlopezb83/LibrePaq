import type { CfdiPreviewData } from '../../../shared/cfdi-preview-parser';

const INTERNAL_XML_PLACEHOLDERS = [
  '<!-- Cargando XML',
  '<!-- XML no disponible',
  '<!-- Error al cargar XML',
  '<!-- Sin coincidencias'
];

export function isInternalXmlPlaceholder(xml: string): boolean {
  const trimmed = xml.trim();
  return INTERNAL_XML_PLACEHOLDERS.some((prefix) => trimmed.startsWith(prefix));
}

export function prettyPrintMinifiedXml(xml: string): string {
  if (!xml || isInternalXmlPlaceholder(xml)) return xml;
  if (!xml.trim().includes('\n')) {
    return xml.replace(/>\s*</g, '>\n<');
  }
  return xml;
}

export function filterXmlPreviewNodes(preview: CfdiPreviewData, xmlSearch: string) {
  const q = xmlSearch.trim().toLowerCase();
  const matches = (text: string) => !q || text.toLowerCase().includes(q);
  const totalRet = preview.impuestos.totalImpuestosRetenidos;

  const showComprobante = matches(
    `Comprobante ${preview.comprobante.version} ${preview.comprobante.serie} ${preview.comprobante.folio} ${preview.comprobante.fecha} ${preview.comprobante.formaPago} ${preview.comprobante.metodoPago} ${preview.comprobante.moneda} ${preview.comprobante.subtotal} ${preview.comprobante.total} ${preview.comprobante.lugarExpedicion}`
  );
  const showEmisor = matches(
    `Emisor ${preview.emisor.rfc} ${preview.emisor.nombre} ${preview.emisor.regimenFiscal}`
  );
  const showReceptor = matches(
    `Receptor ${preview.receptor.rfc} ${preview.receptor.nombre} ${preview.receptor.usoCfdi} ${preview.receptor.domicilioFiscalReceptor} ${preview.receptor.regimenFiscalReceptor}`
  );
  const filteredConceptos = preview.conceptos.filter((c) =>
    matches(
      `Concepto ${c.claveProdServ} ${c.noIdentificacion || ''} ${c.descripcion} ${c.claveUnidad} ${c.unidad || ''} ${c.importe}`
    )
  );
  const showImpuestos = matches(
    `Impuestos Traslados Retenciones ${preview.impuestos.totalImpuestosTrasladados} ${totalRet} ${preview.impuestos.traslados
      .map((t) => `${t.impuesto} ${t.tipoFactor} ${t.importe}`)
      .join(' ')} ${preview.impuestos.retenciones.map((r) => `${r.impuesto} ${r.importe}`).join(' ')}`
  );
  const showTimbre = matches(
    `TimbreFiscalDigital ${preview.timbre.uuid} ${preview.timbre.fechaTimbrado} ${preview.timbre.rfcProvCertif} ${preview.timbre.noCertificadoSat} ${preview.timbre.selloCfd || ''} ${preview.timbre.selloSat || ''}`
  );
  const hasAnyMatchingNode =
    showComprobante || showEmisor || showReceptor || filteredConceptos.length > 0 || showImpuestos || showTimbre;

  return { showComprobante, showEmisor, showReceptor, filteredConceptos, showImpuestos, showTimbre, hasAnyMatchingNode };
}

/**
 * Reconstruye un payload XML mínimo a partir de los metadatos de bóveda cuando no existe el XML original.
 */
export function buildReconstructedXmlPayload(preview: CfdiPreviewData): string {
  const totalRet = preview.impuestos.totalImpuestosRetenidos;
  const retencionesSnippet =
    totalRet > 0
      ? `\n    <cfdi:Retenciones>\n${preview.impuestos.retenciones
          .map((r) => `      <cfdi:Retencion Impuesto="${r.impuesto}" Importe="${r.importe}" />\n`)
          .join('')}    </cfdi:Retenciones>`
      : '';
  const regimenAttr = preview.emisor.regimenFiscal ? ` RegimenFiscal="${preview.emisor.regimenFiscal}"` : '';
  const retAttr = totalRet > 0 ? ` TotalImpuestosRetenidos="${totalRet}"` : '';

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<cfdi:Comprobante Version="${preview.comprobante.version}" Serie="${preview.comprobante.serie}" Folio="${preview.comprobante.folio}" Fecha="${preview.comprobante.fecha}" Total="${preview.comprobante.total}" SubTotal="${preview.comprobante.subtotal}" Moneda="${preview.comprobante.moneda}">\n` +
    `  <cfdi:Emisor Rfc="${preview.emisor.rfc}" Nombre="${preview.emisor.nombre}"${regimenAttr}/>\n` +
    `  <cfdi:Receptor Rfc="${preview.receptor.rfc}" Nombre="${preview.receptor.nombre}" UsoCFDI="${preview.receptor.usoCfdi}"/>\n` +
    `  <cfdi:Impuestos TotalImpuestosTrasladados="${preview.impuestos.totalImpuestosTrasladados}"${retAttr}>${retencionesSnippet}\n` +
    `  </cfdi:Impuestos>\n` +
    `</cfdi:Comprobante>`
  );
}
