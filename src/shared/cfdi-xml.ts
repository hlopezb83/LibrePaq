import { stripXmlAddenda } from './xml-utils';
import type { CfdiCartaPorte, CfdiExportacion, CfdiInformacionGlobal, CfdiRelatedDoc, CfdiTaxBreakdown, CfdiTipo } from './types';
import { leerPagos } from '../../supabase/functions/_shared/cfdi-pago20';
import { findNodes, getAttr, xmlReader } from './cfdi-xml-nodes';
import { parseNomina12Complement, parseStandardImpuestos } from './cfdi-xml-complements';
import { leerRelacionesCfdi } from './cfdi-relaciones';
import { leerEncabezadoCfdi, leerDatosTransporteYExportacion } from './cfdi-xml-encabezado';

export { escapeXmlAttr, decodeXmlEntities } from './xml-utils';
export { buildCfdi40Xml } from './cfdi-xml-builder';

export interface ParsedCfdiPayload {
  uuid: string;
  fecha: string;
  fechaPago?: string | null;
  tipoComprobante: CfdiTipo;
  serie: string;
  folio: string;
  emisorRfc: string;
  emisorNombre: string;
  receptorRfc: string;
  receptorNombre: string;
  conceptoPrincipal: string;
  claveProdServ: string;
  moneda: string;
  tipoCambio: number;
  tipoCambioInvalido?: boolean;
  subtotal: number;
  descuento: number;
  ivaTrasladado: number;
  isrRetenido: number;
  ivaRetenido: number;
  total: number;
  metodoPago: 'PUE' | 'PPD';
  formaPago: string;
  usoCfdi: string;
  uuidRelacionado?: string | null;
  uuidsRelacionados?: string[];
  otrosPagosNomina?: number;
  taxBreakdown?: CfdiTaxBreakdown | null;
  relatedDocs?: CfdiRelatedDoc[] | null;
  exportacion?: CfdiExportacion;
  informacionGlobal?: CfdiInformacionGlobal | null;
  cartaPorte?: CfdiCartaPorte | null;
  xmlRaw: string;
}

export function extractNominaOtrosPagos(xmlRaw: string): number {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean || !clean.includes('TotalOtrosPagos')) return 0;
  // Ronda 16 (P0-18): suma TODOS los nodos <nomina12:Nomina>, no solo el primero.
  let sum = 0;
  for (const m of clean.matchAll(/TotalOtrosPagos=["']([0-9]+(?:\.[0-9]+)?)["']/gi)) {
    sum += Number.parseFloat(m[1] ?? '0') || 0;
  }
  return Number(sum.toFixed(2));
}
export function parseCfdiXmlString(
  xmlRaw: string,
  opts?: { requireStamp?: boolean }
): ParsedCfdiPayload {
  const { comprobante, emisor, receptor, conceptos, fecha, tipoComprobante, uuid } = leerEncabezadoCfdi(xmlRaw, opts);
  let fechaPago: string | null = null;
  let subtotal = parseFloat(getAttr(comprobante, 'SubTotal') || '0') || 0;
  let descuento = parseFloat(getAttr(comprobante, 'Descuento') || '0') || 0;
  let total = parseFloat(getAttr(comprobante, 'Total') || '0') || 0;
  if (tipoComprobante !== 'P' && Math.round(descuento * 100) > Math.round(subtotal * 100)) {
    throw new Error(`INVALID_CFDI_DISCOUNT: El Descuento (${descuento}) no puede exceder el SubTotal (${subtotal}).`);
  }
  let ivaTrasladado = 0;
  let isrRetenido = 0;
  let ivaRetenido = 0;
  let otrosPagosNomina = 0;
  let rawMetodo = (getAttr(comprobante, 'MetodoPago') || 'PUE').toUpperCase();
  let formaPago = getAttr(comprobante, 'FormaPago') || '03';
  const rawMonedaHeader = getAttr(comprobante, 'Moneda').toUpperCase();
  let moneda = rawMonedaHeader && rawMonedaHeader !== 'XXX' ? rawMonedaHeader : 'MXN';
  const parsedTcHeader = parseFloat(getAttr(comprobante, 'TipoCambio') || '');
  let tipoCambioInvalido =
    Boolean(rawMonedaHeader) &&
    rawMonedaHeader !== 'MXN' &&
    rawMonedaHeader !== 'XXX' &&
    (!Number.isFinite(parsedTcHeader) || parsedTcHeader <= 0);
  let tipoCambio =
    moneda === 'MXN' ? 1 : Number.isFinite(parsedTcHeader) && parsedTcHeader > 0 ? parsedTcHeader : 1;
  const headerUuidsRel = leerRelacionesCfdi(comprobante, tipoComprobante);
  let uuidRelacionado: string | null = headerUuidsRel[0] || null;
  let uuidsRelacionados: string[] | undefined =
    headerUuidsRel.length > 0 ? headerUuidsRel : undefined;
  let taxBreakdown: CfdiTaxBreakdown | null = null;
  let relatedDocs: CfdiRelatedDoc[] | null = null;

  if (tipoComprobante === 'P') {
    const pago = leerPagos(xmlReader, comprobante, findNodes(comprobante, 'Totales')[0] ?? null, uuidRelacionado);
    fechaPago = pago.fechaPago;
    subtotal = pago.subtotal;
    ivaTrasladado = pago.ivaTrasladado;
    isrRetenido = pago.isrRetenido;
    ivaRetenido = pago.ivaRetenido;
    total = pago.total;
    formaPago = pago.formaPago;
    moneda = pago.moneda;
    tipoCambio = pago.tipoCambio;
    tipoCambioInvalido = pago.tipoCambioInvalido;
    uuidRelacionado = pago.uuidRelacionado;
    uuidsRelacionados = pago.uuidsRelacionados.length > 0 ? pago.uuidsRelacionados : uuidsRelacionados;
    taxBreakdown = pago.taxBreakdown;
    relatedDocs = pago.relatedDocs;
    rawMetodo = 'PUE';
  } else if (tipoComprobante === 'N') {
    const nom = parseNomina12Complement(comprobante, subtotal, descuento);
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
    const imp = parseStandardImpuestos(comprobante, subtotal - descuento);
    ivaTrasladado = imp.ivaTrasladado;
    isrRetenido = imp.isrRetenido;
    ivaRetenido = imp.ivaRetenido;
    taxBreakdown = imp.taxBreakdown;
    if (tipoComprobante === 'E' && headerUuidsRel.length > 1) {
      relatedDocs = headerUuidsRel.map((u) => ({
        idDocumento: u,
        numParcialidad: 1,
        impSaldoAnt: 0,
        impPagado: 0,
        impSaldoInsoluto: 0,
        monedaDr: moneda
      }));
    }
  }

  const firstConcepto = conceptos[0] ?? null;
  const descriptions = conceptos.map((c) => getAttr(c, 'Descripcion')).filter(Boolean);
  const metodoPago = (rawMetodo === 'PPD' ? 'PPD' : 'PUE') as 'PUE' | 'PPD';
  const { exportacion, informacionGlobal, cartaPorte } = leerDatosTransporteYExportacion(comprobante);
  return {
    uuid,
    fecha,
    ...(fechaPago ? { fechaPago } : {}),
    tipoComprobante,
    serie: getAttr(comprobante, 'Serie'),
    folio: getAttr(comprobante, 'Folio'),
    emisorRfc: getAttr(emisor, 'Rfc').toUpperCase() || 'XAXX010101000',
    emisorNombre: getAttr(emisor, 'Nombre') || 'Emisor CFDI',
    receptorRfc: getAttr(receptor, 'Rfc').toUpperCase() || 'XAXX010101000',
    receptorNombre: getAttr(receptor, 'Nombre') || 'Receptor CFDI',
    conceptoPrincipal:
      descriptions.join(' + ') ||
      (tipoComprobante === 'P'
        ? 'Complemento de Recepción de Pagos 2.0'
        : tipoComprobante === 'T'
          ? 'CFDI de Traslado / Carta Porte'
          : 'Operación comercial amparada por CFDI 4.0'),
    claveProdServ: getAttr(firstConcepto, 'ClaveProdServ') || '80101500',
    moneda,
    tipoCambio,
    ...(tipoCambioInvalido ? { tipoCambioInvalido: true } : {}),
    subtotal: Number(subtotal.toFixed(2)),
    descuento: Number(descuento.toFixed(2)),
    ivaTrasladado: Number(ivaTrasladado.toFixed(2)),
    isrRetenido: Number(isrRetenido.toFixed(2)),
    ivaRetenido: Number(ivaRetenido.toFixed(2)),
    total: Number(total.toFixed(2)),
    metodoPago,
    formaPago,
    usoCfdi:
      getAttr(receptor, 'UsoCFDI') ||
      (tipoComprobante === 'P' ? 'CP01' : tipoComprobante === 'T' ? 'S01' : 'G03'),
    uuidRelacionado,
    uuidsRelacionados,
    otrosPagosNomina,
    taxBreakdown,
    relatedDocs,
    exportacion,
    ...(informacionGlobal ? { informacionGlobal } : {}),
    ...(cartaPorte ? { cartaPorte } : {}),
    xmlRaw
  };
}
