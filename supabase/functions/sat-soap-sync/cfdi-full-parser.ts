import {
  type CfdiRelatedDoc,
  type CfdiTaxBreakdown,
  type ParsedCfdiFull,
  attr,
  decodeXmlEntities,
  findAll,
  findFirst,
  findDirectChildren,
  type XmlElementNode,
  parseXmlTree,
  round2,
  xmlReader
} from './cfdi-xml-tree.ts';
import { interpretarCfdi } from '../_shared/cfdi-parser.ts';
import { calcularImpuestos } from '../_shared/cfdi-impuestos.ts';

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

  const tipoComprobante = (attr(comprobante, 'TipoDeComprobante') || 'I').toUpperCase();
  const rawFecha = attr(comprobante, 'Fecha');
  const fecha = rawFecha ? rawFecha.slice(0, 10) : new Date().toISOString().slice(0, 10);
  const header = { comprobante, emisor, receptor, conceptos, uuid, tipoComprobante, fecha };
  return interpretarCfdi(xmlReader, header, parseStandardImpuestosAndBreakdown);
}

function parseStandardImpuestosAndBreakdown(comprobante: XmlElementNode, netSubtotal: number) {
  const conceptos = findDirectChildren(findFirst(comprobante, 'Conceptos'), 'Concepto');
  const globalImp = findDirectChildren(comprobante, 'Impuestos').at(-1) ?? null;
  const impuestosConceptos = conceptos.flatMap(c => findFirst(c, 'Impuestos') ?? []);
  const { ivaTrasladado, isrRetenido, ivaRetenido, taxBreakdown } = calcularImpuestos(
    xmlReader, { comprobante, conceptos, globalImp, impuestosConceptos }, netSubtotal, 'clasificados'
  );
  return {
    ivaTrasladado: round2(ivaTrasladado),
    isrRetenido: round2(isrRetenido),
    ivaRetenido: round2(ivaRetenido),
    taxBreakdown
  };
}
