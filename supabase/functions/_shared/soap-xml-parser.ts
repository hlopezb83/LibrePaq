interface XmlParserInstance {
  parse: (xmlData: string) => Record<string, unknown>;
}

interface FastXmlParserConstructor {
  new (options?: Record<string, unknown>): XmlParserInstance;
}

let XMLParserCtor: FastXmlParserConstructor;
try {
  // @ts-ignore: Bun/Node resolves 'fast-xml-parser'; Deno resolves 'npm:fast-xml-parser@5.12.1'
  ({ XMLParser: XMLParserCtor } = await import('fast-xml-parser'));
} catch {
  // @ts-ignore: Deno resolves 'npm:fast-xml-parser@5.12.1'; tsc ignores npm: specifier
  ({ XMLParser: XMLParserCtor } = await import('npm:fast-xml-parser@5.12.1'));
}

const SOAP_PARSER_OPTIONS: Record<string, unknown> = {
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
  htmlEntities: true
};

const soapParser = new XMLParserCtor(SOAP_PARSER_OPTIONS);

export function parseSoapXmlDocument(xml: string): Record<string, unknown> | null {
  if (typeof xml !== 'string' || xml.trim().length === 0) return null;
  try {
    const parsed = soapParser.parse(xml);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/** Busca todos los valores de nodo por nombre local (case-insensitive) en el árbol parseado. */
export function findXmlNodesByLocalName(root: unknown, targetLocalName: string): unknown[] {
  const target = targetLocalName.toLowerCase();
  const matches: unknown[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (!isPlainRecord(node)) return;
    for (const [key, val] of Object.entries(node)) {
      if (key.startsWith('@_') || key === '#text' || key === '?xml') continue;
      if (key.toLowerCase() === target) {
        if (Array.isArray(val)) matches.push(...val);
        else matches.push(val);
      }
      visit(val);
    }
  };
  visit(root);
  return matches;
}

export function findFirstXmlNode(root: unknown, targetLocalName: string): unknown {
  const found = findXmlNodesByLocalName(root, targetLocalName);
  return found.length > 0 ? found[0] : undefined;
}

/** Lee un atributo (sin prefijo de namespace) en un nodo XML parseado. */
export function getXmlAttr(node: unknown, attrName: string): string | null {
  if (!isPlainRecord(node)) return null;
  const target = `@_${attrName}`.toLowerCase();
  for (const [k, v] of Object.entries(node)) {
    if (k.toLowerCase() === target && v !== undefined && v !== null) {
      const s = String(v).trim();
      return s.length > 0 ? s : null;
    }
  }
  return null;
}

/** Extrae texto de un nodo XML tratando `i:nil="true"` / `xsi:nil="true"` y nodos vacíos como `null`. */
export function extractNodeText(node: unknown): string | null {
  if (node === null || node === undefined) return null;
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
    const s = String(node).trim();
    return s.length > 0 ? s : null;
  }
  if (!isPlainRecord(node)) return null;
  const nilAttr = getXmlAttr(node, 'nil');
  if (nilAttr && nilAttr.toLowerCase() === 'true') return null;
  if ('#text' in node) {
    return extractNodeText(node['#text']);
  }
  return null;
}

/** Extrae el texto del primer tag coincidente en un XML SOAP, respetando prefijos, entidades y nil="true". */
export function extractSoapTagText(doc: Record<string, unknown> | null, tagName: string): string | null {
  if (!doc) return null;
  const nodes = findXmlNodesByLocalName(doc, tagName);
  for (const node of nodes) {
    const txt = extractNodeText(node);
    if (txt !== null) return txt;
    if (isPlainRecord(node) && getXmlAttr(node, 'nil')?.toLowerCase() === 'true') {
      return null;
    }
  }
  return null;
}

export function extractSoapTagTextList(doc: Record<string, unknown> | null, tagName: string): string[] {
  if (!doc) return [];
  const nodes = findXmlNodesByLocalName(doc, tagName);
  const out: string[] = [];
  for (const node of nodes) {
    const txt = extractNodeText(node);
    if (txt) out.push(txt);
  }
  return out;
}

export interface SoapFaultInfo {
  detected: boolean;
  code: string | null;
  message: string | null;
}

export function extractSoapFault(doc: Record<string, unknown> | null): SoapFaultInfo | null {
  if (!doc) return null;
  const faultNode = findFirstXmlNode(doc, 'Fault');
  if (faultNode === undefined) return null;
  if (typeof faultNode === 'string') {
    return { detected: true, code: null, message: faultNode.trim() || null };
  }
  if (!isPlainRecord(faultNode)) {
    return { detected: true, code: null, message: null };
  }
  const code =
    extractSoapTagText(faultNode, 'faultcode') ??
    extractSoapTagText(faultNode, 'Value') ??
    null;
  const message =
    extractSoapTagText(faultNode, 'faultstring') ??
    extractSoapTagText(faultNode, 'Text') ??
    extractNodeText(faultNode) ??
    null;
  return { detected: true, code, message };
}
