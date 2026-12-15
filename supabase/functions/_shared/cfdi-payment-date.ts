/**
 * Elimina nodos `<cfdi:Addenda>` / `<Addenda>` (con o sin prefijo de namespace)
 * antes de parsear un CFDI para evitar que etiquetas propietarias contaminen
 * Conceptos, Impuestos, Pagos o Documentos Relacionados.
 */
export function stripXmlAddenda(xmlRaw: string): string {
  if (!xmlRaw) return '';
  return xmlRaw
    .replace(/<(?:[A-Za-z_][\w.-]*:)?Addenda\b[^>]*>[\s\S]*?<\/(?:[A-Za-z_][\w.-]*:)?Addenda\s*>/gi, '')
    .replace(/<(?:[A-Za-z_][\w.-]*:)?Addenda\b[^>]*\/\s*>/gi, '');
}

/**
 * Extrae FechaPago (YYYY-MM-DD) de XMLs Tipo P (Pago 1.0/2.0) o Tipo N (Nómina 1.2),
 * aislando previamente la Addenda.
 */
export function extractCfdiFechaPago(xmlRaw: unknown, tipoComprobante: unknown): string | null {
  if (typeof xmlRaw !== 'string' || xmlRaw.trim().length === 0) return null;
  const tipo = String(tipoComprobante || '').toUpperCase();
  if (tipo !== 'P' && tipo !== 'N') return null;
  const clean = stripXmlAddenda(xmlRaw.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, ''));
  const pattern =
    tipo === 'P'
      ? /<(?:[A-Za-z_][\w.-]*:)?Pago\b[^>]*\bFechaPago\s*=\s*["']([^"']+)["']/i
      : /<(?:[A-Za-z_][\w.-]*:)?Nomina\b[^>]*\bFechaPago\s*=\s*["']([^"']+)["']/i;
  const match = pattern.exec(clean);
  if (!match?.[1]) return null;
  const trimmed = match[1].trim();
  return trimmed.length >= 10 ? trimmed.slice(0, 10) : trimmed || null;
}

/** La fecha registrada prevalece. Solo los pagos y nóminas antiguos necesitan leer el XML. */
export function resolveCfdiPaymentDate(row: {
  tipo_comprobante?: unknown;
  fecha_pago?: unknown;
  xml_raw?: unknown;
}): string | null {
  const stored = typeof row.fecha_pago === 'string' ? row.fecha_pago.trim() : '';
  return stored ? stored.slice(0, 10) : extractCfdiFechaPago(row.xml_raw, row.tipo_comprobante);
}
