export interface CfdiTaxBreakdown {
  base16: number;
  iva16: number;
  base8: number;
  iva8: number;
  base0: number;
  baseExento: number;
  baseNoObjeto?: number;
  ieps: number;
  objetoImp?: string;
  isSyntheticFallback?: boolean;
  localRetenido?: number;
  localTrasladado?: number;
}

export interface CfdiRelatedDoc {
  idDocumento: string;
  numParcialidad: number;
  impSaldoAnt: number;
  impPagado: number;
  impSaldoInsoluto: number;
  fechaPago?: string;
  monedaDr?: string;
  equivalenciaDr?: number;
  equivalenciaDrInvalida?: boolean;
  saldoInsolutoInconsistente?: boolean;
  pagoMoneda?: string;
  pagoTipoCambio?: number;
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

export function decodeXmlEntities(value: string): string {
  if (!value || !value.includes('&')) return value;
  return value
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _m;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _m;
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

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
