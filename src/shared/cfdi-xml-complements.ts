import { findNode, findNodes, getAttr, type XmlNode } from './cfdi-xml-nodes';
import { stripXmlAddenda } from './xml-utils';
export { extractCfdiTaxBreakdown } from './cfdi-xml-breakdown';

export { parsePago20Complement } from './cfdi-xml-pago';

export { findNode, findNodes, getAttr, type XmlNode };

function numAttr(node: unknown, name: string): number {
  return parseFloat(getAttr(node, name) || '0') || 0;
}

export function extractNominaTipoRegimen(xmlRaw?: string | null): string {
  if (!xmlRaw) return '';
  const clean = stripXmlAddenda(xmlRaw);
  const nomMatch = /<(?:[A-Za-z_][\w.-]*:)?Nomina\b[\s\S]*$/i.exec(clean);
  const scope = nomMatch ? nomMatch[0] : clean;
  const m = /<(?:[A-Za-z_][\w.-]*:)?Receptor\b[^>]*\bTipoRegimen\s*=\s*["']([^"']+)["']/i.exec(scope);
  return m?.[1]?.trim() ?? '';
}

export function parseNomina12Complement(doc: XmlNode, baseSubtotal: number, baseDescuento = 0) {
  // Ronda 16 (P0-18): iterar TODOS los nodos <nomina12:Nomina> y acumular sus totales.
  const nominaNodes = findNodes(doc, 'Nomina');
  if (nominaNodes.length === 0) {
    const single = findNode(doc, 'Nomina');
    if (single) nominaNodes.push(single);
  }
  const rawFechaPago = nominaNodes.map((n) => getAttr(n, 'FechaPago')).find((f) => f !== '') ?? '';
  const fechaPago = rawFechaPago ? rawFechaPago.slice(0, 10) : null;
  const tipoRegimenNomina = nominaNodes
    .map((n) => getAttr(findNode(n, 'Receptor'), 'TipoRegimen').trim())
    .find((r) => r !== '') || undefined;
  const hasRawPercepciones = nominaNodes.some((n) => getAttr(n, 'TotalPercepciones') !== '');
  let totalPercepciones = 0;
  let totalOtrosPagos = 0;
  let totalImpuestosRet = 0;
  let totalOtrasDed = 0;
  let totalDeducciones = 0;
  for (const n of nominaNodes) {
    const ded = findNode(n, 'Deducciones');
    totalPercepciones += numAttr(n, 'TotalPercepciones');
    totalOtrosPagos += numAttr(n, 'TotalOtrosPagos');
    totalDeducciones += numAttr(n, 'TotalDeducciones');
    totalImpuestosRet += numAttr(ded, 'TotalImpuestosRetenidos');
    totalOtrasDed += numAttr(ded, 'TotalOtrasDeducciones');
  }
  if (!hasRawPercepciones) totalPercepciones = baseSubtotal;
  const rawTotalPercepciones = hasRawPercepciones ? String(totalPercepciones) : '';

  const subtotal =
    rawTotalPercepciones !== ''
      ? Number((totalPercepciones + totalOtrosPagos).toFixed(2))
      : Number(baseSubtotal.toFixed(2));
  const isrRetenido = Number(totalImpuestosRet.toFixed(2));
  const descuento =
    totalOtrasDed > 0
      ? Number(totalOtrasDed.toFixed(2))
      : totalDeducciones > 0
        ? Number(Math.max(0, totalDeducciones - isrRetenido).toFixed(2))
        : Number(baseDescuento.toFixed(2));
  const total = Number((subtotal - isrRetenido - descuento).toFixed(2));

  return {
    fechaPago,
    subtotal,
    isrRetenido,
    descuento,
    total,
    otrosPagosNomina: Number(totalOtrosPagos.toFixed(2)),
    ...(tipoRegimenNomina ? { tipoRegimenNomina } : {})
  };
}

export function parseStandardImpuestos(doc: XmlNode) {
  const comprobanteNode = findNode(doc, 'Comprobante') ?? doc;
  const directImpuestosRaw = comprobanteNode['Impuestos'];
  const globalImpuestosAttrs: XmlNode | null = Array.isArray(directImpuestosRaw)
    ? ((directImpuestosRaw[directImpuestosRaw.length - 1] as XmlNode) ?? null)
    : directImpuestosRaw && typeof directImpuestosRaw === 'object'
      ? (directImpuestosRaw as XmlNode)
      : null;

  const conceptosNode = comprobanteNode?.['Conceptos'] ?? doc['Conceptos'];
  const conceptImpuestosNodes = conceptosNode ? findNodes(conceptosNode, 'Impuestos') : [];

  let ivaTrasladado = 0;
  let isrRetenido = 0;
  let ivaRetenido = 0;

  const trasladosNodes = globalImpuestosAttrs ? findNodes(globalImpuestosAttrs, 'Traslado') : [];
  if (trasladosNodes.length > 0) {
    for (const t of trasladosNodes) {
      const imp = getAttr(t, 'Impuesto');
      const importe = parseFloat(getAttr(t, 'Importe') || '0') || 0;
      if (imp === '002' || !imp) ivaTrasladado += importe;
    }
  } else {
    const conceptTraslados = conceptImpuestosNodes.flatMap((ci) => findNodes(ci, 'Traslado'));
    for (const t of conceptTraslados) {
      const imp = getAttr(t, 'Impuesto');
      const importe = parseFloat(getAttr(t, 'Importe') || '0') || 0;
      if (imp === '002' || !imp) ivaTrasladado += importe;
    }
    if (conceptTraslados.length === 0 && globalImpuestosAttrs) {
      ivaTrasladado =
        parseFloat(getAttr(globalImpuestosAttrs, 'TotalImpuestosTrasladados') || '0') || 0;
    }
  }

  const retencionesNodes = globalImpuestosAttrs ? findNodes(globalImpuestosAttrs, 'Retencion') : [];
  const targetRetenciones =
    retencionesNodes.length > 0
      ? retencionesNodes
      : conceptImpuestosNodes.flatMap((ci) => findNodes(ci, 'Retencion'));
  for (const r of targetRetenciones) {
    const imp = getAttr(r, 'Impuesto');
    const importe = parseFloat(getAttr(r, 'Importe') || '0') || 0;
    if (imp === '001') isrRetenido += importe;
    if (imp === '002') ivaRetenido += importe;
  }

  const totalRetenidos =
    parseFloat(getAttr(globalImpuestosAttrs, 'TotalImpuestosRetenidos') || '0') || 0;
  if (isrRetenido === 0 && ivaRetenido === 0 && totalRetenidos > 0) {
    isrRetenido = totalRetenidos;
  }

  return { ivaTrasladado, isrRetenido, ivaRetenido };
}
