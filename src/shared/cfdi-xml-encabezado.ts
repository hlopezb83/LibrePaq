import { XMLParser } from 'fast-xml-parser';
import { SAFETY_BOUNDS } from './sat-constants';
import { getTodayLocalIso } from './date-utils';
import { stripXmlAddenda } from './xml-utils';
import type { CfdiCartaPorte, CfdiExportacion, CfdiInformacionGlobal, CfdiTipo } from './types';
import { findNode, findNodes, getAttr, type XmlNode } from './cfdi-xml-complements';
import { round2 } from './cfdi-xml-nodes';

let cachedXmlParser: XMLParser | null = null;

function getXmlParser(): XMLParser {
  if (!cachedXmlParser) {
    cachedXmlParser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      removeNSPrefix: true,
      trimValues: true,
      parseAttributeValue: false,
      processEntities: false
    });
  }
  return cachedXmlParser;
}
export function leerEncabezadoCfdi(xmlRaw: string, opts?: { requireStamp?: boolean }) {
  if (typeof xmlRaw !== 'string' || xmlRaw.trim().length === 0) {
    throw new Error('CFDI_XML_EMPTY: El contenido XML está vacío.');
  }
  if (xmlRaw.length > SAFETY_BOUNDS.MAX_XML_BYTES) {
    throw new Error('CFDI_XML_TOO_LARGE: El archivo XML excede el límite de seguridad de 5 MB.');
  }

  const parsed = getXmlParser().parse(stripXmlAddenda(xmlRaw)) as XmlNode;
  const comprobante = findNode(parsed, 'Comprobante');
  if (!comprobante) {
    throw new Error('CFDI_INVALID_ROOT: El archivo XML no contiene el nodo raíz oficial <cfdi:Comprobante>.');
  }
  const emisor = findNode(comprobante, 'Emisor');
  const receptor = findNode(comprobante, 'Receptor');
  const timbre = findNode(comprobante, 'TimbreFiscalDigital');
  const conceptos = findNodes(comprobante, 'Concepto');
  if (conceptos.length > SAFETY_BOUNDS.MAX_XML_CONCEPTOS) {
    throw new Error(
      `CFDI_XML_MAX_CONCEPTOS_EXCEEDED: El comprobante contiene ${conceptos.length} conceptos y excede el límite de ${SAFETY_BOUNDS.MAX_XML_CONCEPTOS}.`
    );
  }

  const rawFecha = getAttr(comprobante, 'Fecha') || getTodayLocalIso();
  const fecha = rawFecha.slice(0, 10);
  const rawTipo = (getAttr(comprobante, 'TipoDeComprobante') || 'I').toUpperCase();
  const tipoComprobante: CfdiTipo = (
    ['I', 'E', 'P', 'N', 'T'].includes(rawTipo) ? rawTipo : 'I'
  ) as CfdiTipo;

  const timbreUuid = getAttr(timbre, 'UUID').toUpperCase();
  if (opts?.requireStamp && !timbreUuid) {
    throw new Error('CFDI_NOT_STAMPED: El comprobante no contiene el nodo oficial TimbreFiscalDigital emitido por el SAT.');
  }
  const uuid = timbreUuid || crypto.randomUUID().toUpperCase();
  return { comprobante, emisor, receptor, conceptos, fecha, tipoComprobante, uuid };
}

export function leerDatosTransporteYExportacion(comprobante: XmlNode) {
  const rawExp = getAttr(comprobante, 'Exportacion').trim();
  const exportacion: CfdiExportacion = (['01', '02', '03', '04'].includes(rawExp) ? rawExp : '01') as CfdiExportacion;
  const igNode = findNode(comprobante, 'InformacionGlobal');
  const informacionGlobal: CfdiInformacionGlobal | null = igNode
    ? {
        periodicidad: getAttr(igNode, 'Periodicidad'),
        meses: getAttr(igNode, 'Meses'),
        anio: getAttr(igNode, 'Año') || getAttr(igNode, 'Anio')
      }
    : null;
  const cpNode = findNode(comprobante, 'CartaPorte');
  const cpDistRaw = cpNode ? getAttr(cpNode, 'TotalDistRec') : '';
  const cpDist = cpDistRaw ? Number.parseFloat(cpDistRaw) : Number.NaN;
  const cpId = cpNode ? getAttr(cpNode, 'IdCCP') : '';
  const cpVersion = cpNode ? getAttr(cpNode, 'Version') || '3.1' : '';
  const ID_CCP_RE =
    /^CCC[0-9A-Fa-f]{5}-[0-9A-Fa-f]{4}-4[0-9A-Fa-f]{3}-[89ABab][0-9A-Fa-f]{3}-[0-9A-Fa-f]{12}$/;
  const cartaPorte: CfdiCartaPorte | null = cpNode
    ? {
        version: cpVersion,
        idCcp: cpId,
        idCcpValid: (cpVersion === '3.1' || cpVersion === '3.0') && ID_CCP_RE.test(cpId),
        transpInternac: getAttr(cpNode, 'TranspInternac') || 'No',
        ...(Number.isFinite(cpDist) ? { totalDistRec: round2(cpDist) } : {})
      }
    : null;
  return { exportacion, informacionGlobal, cartaPorte };
}
