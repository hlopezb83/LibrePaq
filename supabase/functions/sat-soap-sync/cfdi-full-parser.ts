import {
  type CfdiRelatedDoc,
  type CfdiTaxBreakdown,
  type ParsedCfdiFull,
  attr,
  decodeXmlEntities,
  findAll,
  findFirst,
  numAttr,
  parseXmlTree,
  round2,
  xmlReader
} from './cfdi-xml-tree.ts';
import { leerPagos } from '../_shared/cfdi-pago20.ts';
import { parseNomina12, parseStandardImpuestosAndBreakdown } from './cfdi-impuestos-parser.ts';

export {
  decodeXmlEntities,
  type CfdiRelatedDoc,
  type CfdiTaxBreakdown,
  type ParsedCfdiFull
};

const MAX_XML_BYTES = 5 * 1024 * 1024;
const MAX_XML_CONCEPTOS = 1000;

/** Parser CFDI 4.0/3.3 completo (Deno-compatible) con entidades XML, multi-tasa, Pagos 2.0 y Nómina 1.2. */
export function parseCfdiFull(xmlRaw: string): ParsedCfdiFull | null {
  if (typeof xmlRaw !== 'string' || xmlRaw.trim().length === 0) return null;
  if (xmlRaw.length > MAX_XML_BYTES) return null;
  const tree = parseXmlTree(xmlRaw);
  const comprobante = findFirst(tree, 'Comprobante');
  if (!comprobante) return null;

  const timbre = findFirst(comprobante, 'TimbreFiscalDigital');
  const uuid = attr(timbre, 'UUID').toUpperCase();
  if (!uuid) return null;

  const emisor = findFirst(comprobante, 'Emisor');
  const receptor = findFirst(comprobante, 'Receptor');
  const conceptos = findAll(findFirst(comprobante, 'Conceptos'), 'Concepto');
  if (conceptos.length > MAX_XML_CONCEPTOS) return null;
  const firstConcepto = conceptos[0] ?? null;

  const tipoComprobante = (attr(comprobante, 'TipoDeComprobante') || 'I').toUpperCase();
  const rawFecha = attr(comprobante, 'Fecha');
  const fecha = rawFecha ? rawFecha.slice(0, 10) : new Date().toISOString().slice(0, 10);
  let fechaPago: string | null = null;

  let subtotal = numAttr(comprobante, 'SubTotal');
  let descuento = numAttr(comprobante, 'Descuento');
  let total = numAttr(comprobante, 'Total');
  if (tipoComprobante !== 'P' && Math.round(descuento * 100) > Math.round(subtotal * 100)) {
    throw new Error(`INVALID_CFDI_DISCOUNT: El Descuento (${descuento}) no puede exceder el SubTotal (${subtotal}).`);
  }
  let ivaTrasladado = 0;
  let isrRetenido = 0;
  let ivaRetenido = 0;
  let otrosPagosNomina: number | undefined;
  let rawMetodo = (attr(comprobante, 'MetodoPago') || 'PUE').toUpperCase();
  let formaPago = attr(comprobante, 'FormaPago') || '03';
  const rawMoneda = attr(comprobante, 'Moneda').toUpperCase();
  let moneda = rawMoneda && rawMoneda !== 'XXX' ? rawMoneda : 'MXN';
  const parsedTcHeader = parseFloat(attr(comprobante, 'TipoCambio'));
  let tipoCambioInvalido =
    Boolean(rawMoneda) &&
    rawMoneda !== 'MXN' &&
    rawMoneda !== 'XXX' &&
    (!Number.isFinite(parsedTcHeader) || parsedTcHeader <= 0);
  let tipoCambio =
    moneda === 'MXN' ? 1 : Number.isFinite(parsedTcHeader) && parsedTcHeader > 0 ? parsedTcHeader : 1;

  const relEntries: Array<{ tipoRelacion: string; uuid: string }> = [];
  const relGroups = findAll(comprobante, 'CfdiRelacionados');
  if (relGroups.length > 0) {
    for (const g of relGroups) {
      const tipoRel = attr(g, 'TipoRelacion').trim();
      for (const n of findAll(g, 'CfdiRelacionado')) {
        const u = attr(n, 'UUID').toUpperCase();
        if (u) relEntries.push({ tipoRelacion: tipoRel, uuid: u });
      }
    }
  } else {
    for (const n of findAll(comprobante, 'CfdiRelacionado')) {
      const u = attr(n, 'UUID').toUpperCase();
      if (u) relEntries.push({ tipoRelacion: '', uuid: u });
    }
  }
  // Tipo E: 01/02/03 (nota de crédito, devolución, descuento) > otros > 04 (sustitución).
  const PRIORITY_E_RELS = new Set(['01', '02', '03']);
  const prioritizedEntries =
    tipoComprobante === 'E'
      ? [
          ...relEntries.filter((e) => PRIORITY_E_RELS.has(e.tipoRelacion)),
          ...relEntries.filter((e) => !PRIORITY_E_RELS.has(e.tipoRelacion) && e.tipoRelacion !== '04'),
          ...relEntries.filter((e) => e.tipoRelacion === '04')
        ]
      : relEntries;
  let uuidsRelacionados = Array.from(new Set(prioritizedEntries.map((e) => e.uuid)));
  let uuidRelacionado: string | null = uuidsRelacionados[0] || null;
  let taxBreakdown: CfdiTaxBreakdown | null = null;
  let relatedDocs: CfdiRelatedDoc[] | null = null;

  if (tipoComprobante === 'P') {
    const p20 = leerPagos(xmlReader, comprobante, findFirst(comprobante, 'Totales'), uuidRelacionado);
    fechaPago = p20.fechaPago;
    subtotal = p20.subtotal;
    ivaTrasladado = p20.ivaTrasladado;
    isrRetenido = p20.isrRetenido;
    ivaRetenido = p20.ivaRetenido;
    total = p20.total;
    formaPago = p20.formaPago;
    moneda = p20.moneda;
    tipoCambio = p20.tipoCambio;
    tipoCambioInvalido = p20.tipoCambioInvalido;
    uuidRelacionado = p20.uuidRelacionado;
    if (p20.uuidsRelacionados.length > 0) uuidsRelacionados = p20.uuidsRelacionados;
    taxBreakdown = p20.taxBreakdown;
    relatedDocs = p20.relatedDocs;
    rawMetodo = 'PUE';
  } else if (tipoComprobante === 'N') {
    const nom = parseNomina12(comprobante, subtotal, descuento);
    fechaPago = nom.fechaPago;
    subtotal = nom.subtotal;
    isrRetenido = nom.isrRetenido;
    descuento = nom.descuento;
    total = nom.total;
    otrosPagosNomina = nom.otrosPagosNomina;
    rawMetodo = 'PUE';
    formaPago = '99';
  } else if (tipoComprobante === 'T') {
    subtotal = 0;
    descuento = 0;
    total = 0;
    rawMetodo = 'PUE';
    formaPago = '99';
  } else {
    const imp = parseStandardImpuestosAndBreakdown(comprobante, subtotal - descuento);
    ivaTrasladado = imp.ivaTrasladado;
    isrRetenido = imp.isrRetenido;
    ivaRetenido = imp.ivaRetenido;
    taxBreakdown = imp.taxBreakdown;
    if (tipoComprobante === 'E' && uuidsRelacionados.length > 1) {
      relatedDocs = uuidsRelacionados.map((u) => ({
        idDocumento: u,
        numParcialidad: 1,
        impSaldoAnt: 0,
        impPagado: 0,
        impSaldoInsoluto: 0,
        monedaDr: moneda
      }));
    }
  }

  const descriptions = conceptos.map((c) => attr(c, 'Descripcion')).filter(Boolean);
  const metodoPago = rawMetodo === 'PPD' ? 'PPD' : 'PUE';
  const rawExp = attr(comprobante, 'Exportacion').trim();
  const exportacion = (['01', '02', '03', '04'].includes(rawExp) ? rawExp : '01') as '01' | '02' | '03' | '04';
  const igNode = findFirst(comprobante, 'InformacionGlobal');
  const informacionGlobal = igNode
    ? {
        periodicidad: attr(igNode, 'Periodicidad'),
        meses: attr(igNode, 'Meses'),
        anio: attr(igNode, 'Año') || attr(igNode, 'Anio')
      }
    : null;
  const cpNode = findFirst(comprobante, 'CartaPorte');
  const cpVersion = cpNode ? attr(cpNode, 'Version') || '3.1' : '';
  const cpId = cpNode ? attr(cpNode, 'IdCCP') : '';
  const cpDistRaw = cpNode ? attr(cpNode, 'TotalDistRec') : '';
  const cpDist = cpDistRaw ? parseFloat(cpDistRaw) : Number.NaN;
  const ID_CCP_RE =
    /^CCC[0-9A-Fa-f]{5}-[0-9A-Fa-f]{4}-4[0-9A-Fa-f]{3}-[89ABab][0-9A-Fa-f]{3}-[0-9A-Fa-f]{12}$/;
  const cartaPorte = cpNode
    ? {
        version: cpVersion,
        idCcp: cpId,
        idCcpValid: (cpVersion === '3.1' || cpVersion === '3.0') && ID_CCP_RE.test(cpId),
        transpInternac: attr(cpNode, 'TranspInternac') || 'No',
        ...(Number.isFinite(cpDist) ? { totalDistRec: round2(cpDist) } : {})
      }
    : null;

  return {
    uuid,
    fecha,
    ...(fechaPago ? { fechaPago } : {}),
    tipoComprobante,
    serie: attr(comprobante, 'Serie'),
    folio: attr(comprobante, 'Folio'),
    emisorRfc: attr(emisor, 'Rfc').toUpperCase() || 'XAXX010101000',
    emisorNombre: attr(emisor, 'Nombre') || 'Emisor CFDI',
    receptorRfc: attr(receptor, 'Rfc').toUpperCase() || 'XAXX010101000',
    receptorNombre: attr(receptor, 'Nombre') || 'Receptor CFDI',
    conceptoPrincipal:
      descriptions.join(' + ') ||
      (tipoComprobante === 'P'
        ? 'Complemento de Recepción de Pagos 2.0'
        : tipoComprobante === 'T'
          ? 'CFDI de Traslado / Carta Porte'
          : 'Operación comercial amparada por CFDI 4.0'),
    claveProdServ: attr(firstConcepto, 'ClaveProdServ') || '80101500',
    moneda,
    tipoCambio,
    ...(tipoCambioInvalido ? { tipoCambioInvalido: true } : {}),
    subtotal: round2(subtotal),
    descuento: round2(descuento),
    ivaTrasladado: round2(ivaTrasladado),
    isrRetenido: round2(isrRetenido),
    ivaRetenido: round2(ivaRetenido),
    total: round2(total),
    metodoPago,
    formaPago,
    usoCfdi:
      attr(receptor, 'UsoCFDI') ||
      (tipoComprobante === 'P' ? 'CP01' : tipoComprobante === 'T' ? 'S01' : 'G03'),
    uuidRelacionado,
    ...(uuidsRelacionados.length > 0 ? { uuidsRelacionados } : {}),
    ...(otrosPagosNomina !== undefined ? { otrosPagosNomina } : {}),
    taxBreakdown,
    relatedDocs,
    exportacion,
    ...(informacionGlobal ? { informacionGlobal } : {}),
    ...(cartaPorte ? { cartaPorte } : {})
  };
}
