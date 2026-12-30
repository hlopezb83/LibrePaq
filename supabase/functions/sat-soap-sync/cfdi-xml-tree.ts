import type { PagoReader } from '../_shared/cfdi-pago-impuestos.ts';
import type { CfdiTaxBreakdown as Breakdown, RelatedPayment } from '../_shared/cfdi-types.ts';
import { decodeXmlEntities } from '../_shared/xml-entities.ts';

export { decodeXmlEntities };

export interface CfdiTaxBreakdown extends Breakdown {
  localRetenido?: number;
  localTrasladado?: number;
}

export interface CfdiRelatedDoc extends RelatedPayment {
  fechaPago?: string;
}

export interface ParsedCfdiFull {
  uuid: string;
  fecha: string;
  fechaPago?: string | null;
  tipoComprobante: string;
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
  metodoPago: string;
  formaPago: string;
  usoCfdi: string;
  uuidRelacionado: string | null;
  uuidsRelacionados?: string[];
  otrosPagosNomina?: number;
  taxBreakdown: CfdiTaxBreakdown | null;
  relatedDocs: CfdiRelatedDoc[] | null;
  exportacion?: '01' | '02' | '03' | '04';
  informacionGlobal?: { periodicidad: string; meses: string; anio: string } | null;
  cartaPorte?: {
    version: string;
    idCcp: string;
    idCcpValid: boolean;
    transpInternac: string;
    totalDistRec?: number;
  } | null;
}

export interface XmlElementNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlElementNode[];
}

export const round2 = (n: number): number => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([A-Za-z_][\wñÑ:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(attrText)) !== null) {
    const rawName = m[1] || '';
    const localName = rawName.includes(':') ? rawName.split(':').pop()! : rawName;
    attrs[localName.toLowerCase()] = decodeXmlEntities((m[2] ?? m[3] ?? '').trim());
  }
  return attrs;
}

const MAX_XML_TAGS = 2500;

export function parseXmlTree(xmlRaw: string): XmlElementNode {
  const cleaned = xmlRaw
    .replace(/<(?:[A-Za-z_][\w.-]*:)?Addenda\b[^>]*>[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?Addenda\s*>/gi, '')
    .replace(/<(?:[A-Za-z_][\w.-]*:)?Addenda\b[^>]*\/\s*>/gi, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '');
  const root: XmlElementNode = { name: '__root__', attrs: {}, children: [] };
  const stack: XmlElementNode[] = [root];
  const tagRegex = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+(?:"[^"]*"|'[^']*'|[^<>"'/])*)?)(\/?)>/g;
  let m: RegExpExecArray | null;
  let tagCount = 0;

  while ((m = tagRegex.exec(cleaned)) !== null) {
    const isClosing = m[1] === '/';
    const rawName = m[2] || '';
    const localName = rawName.includes(':') ? rawName.split(':').pop()! : rawName;
    const attrText = m[3] || '';
    const isSelfClosing = m[4] === '/';

    if (isClosing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i]!.name.toLowerCase() === localName.toLowerCase()) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    tagCount += 1;
    if (tagCount > MAX_XML_TAGS) {
      throw new Error(
        `CFDI_XML_MAX_TAGS_EXCEEDED: El archivo XML excede el límite de seguridad de ${MAX_XML_TAGS} nodos.`
      );
    }

    const node: XmlElementNode = {
      name: localName,
      attrs: attrText ? parseAttributes(attrText) : {},
      children: []
    };
    stack[stack.length - 1]!.children.push(node);
    if (!isSelfClosing) {
      stack.push(node);
    }
  }
  return root;
}

export function findFirst(node: XmlElementNode | null, targetName: string): XmlElementNode | null {
  if (!node) return null;
  const target = targetName.toLowerCase();
  for (const child of node.children) {
    if (child.name.toLowerCase() === target) return child;
  }
  for (const child of node.children) {
    const found = findFirst(child, targetName);
    if (found) return found;
  }
  return null;
}

export function findAll(node: XmlElementNode | null, targetName: string, out: XmlElementNode[] = []): XmlElementNode[] {
  if (!node) return out;
  const target = targetName.toLowerCase();
  for (const child of node.children) {
    if (child.name.toLowerCase() === target) out.push(child);
    findAll(child, targetName, out);
  }
  return out;
}

export function findDirectChildren(node: XmlElementNode | null, targetName: string): XmlElementNode[] {
  if (!node) return [];
  const target = targetName.toLowerCase();
  return node.children.filter((c) => c.name.toLowerCase() === target);
}

export const attr = (node: XmlElementNode | null, key: string): string =>
  node?.attrs[key.toLowerCase()] ?? '';

export const numAttr = (node: XmlElementNode | null, key: string): number => {
  const val = parseFloat(attr(node, key));
  return Number.isFinite(val) ? val : 0;
};

export const xmlReader: PagoReader<XmlElementNode> = {
  getAttr: attr, numAttr, findNodes: findAll, findNode: findFirst, round2,
  // Edge elige el primer importe distinto de cero y entrega impuestos solo en el encabezado.
  taxNumber: (node, name) => numAttr(node, name + 'P') || numAttr(node, name + 'DR') || numAttr(node, name),
  includePaymentTaxes: false
};
