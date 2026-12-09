/** Helpers puros de sat-status-verify: Total literal de xml_raw, mes efectivo CDMX y precedencia 69-B conclusiva. */
export {
  isConclusive69B,
  normalizeSat69BSituacion,
  parse69BDateMs,
  pickMostConclusive69B,
  type Sat69BPrecedenceItem,
  type Sat69BSituacion as CanonicalSat69BSituacion
} from '../_shared/sat-69b-precedence.ts';

export type Sat69BSituacionKey = 'PRESUNTO' | 'DEFINITIVO' | 'DESVIRTUADO' | 'SENTENCIA_FAVORABLE';

/**
 * Precedencia 69-B (mayor = más conclusivo). Una resolución conclusiva nunca debe ser pisada por una anterior:
 * SENTENCIA_FAVORABLE > DEFINITIVO > DESVIRTUADO > PRESUNTO.
 */
export const SITUACION_69B_PRECEDENCE: Record<Sat69BSituacionKey, number> = {
  SENTENCIA_FAVORABLE: 4,
  DEFINITIVO: 3,
  DESVIRTUADO: 2,
  PRESUNTO: 1
};

/** Rango de una situación 69-B (acepta variantes `FAVORABLE`, `SENTENCIA`, etc.). 0 si no se reconoce. */
export function rank69BSituacion(raw: unknown): number {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (!upper) return 0;
  if (upper.includes('SENTENCIA') || upper.includes('FAVORABLE')) return SITUACION_69B_PRECEDENCE.SENTENCIA_FAVORABLE;
  if (upper.includes('DEFINITIV')) return SITUACION_69B_PRECEDENCE.DEFINITIVO;
  if (upper.includes('DESVIRTUAD')) return SITUACION_69B_PRECEDENCE.DESVIRTUADO;
  if (upper.includes('PRESUNT')) return SITUACION_69B_PRECEDENCE.PRESUNTO;
  return 0;
}

/** Lee un atributo del nodo raíz `<cfdi:Comprobante ...>` (literal, sin conversión numérica). */
export function extractComprobanteAttr(xmlRaw: string | null | undefined, attr: string): string | null {
  const xml = String(xmlRaw ?? '');
  const tag = xml.match(/<(?:[A-Za-z0-9_-]+:)?Comprobante\b[^>]*>/);
  if (!tag) return null;
  const re = new RegExp(`(?:^|[\\s])${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const m = tag[0].match(re);
  const value = (m?.[1] ?? m?.[2] ?? '').trim();
  return value || null;
}

/**
 * Total para `tt` de ConsultaCFDIService: `Comprobante@Total` literal de `xml_raw` (0 para Tipo P).
 * Cae a `fallbackTotal` (columna `total`) solo si el XML no trae un Total numérico válido.
 */
export function resolveSatTotalLiteral(params: {
  xmlRaw: string | null | undefined;
  tipoComprobante?: string | null;
  fallbackTotal?: number | string | null;
}): string {
  const tipoXml = extractComprobanteAttr(params.xmlRaw, 'TipoDeComprobante');
  const tipo = String(tipoXml || params.tipoComprobante || '').trim().toUpperCase();
  if (tipo === 'P') return '0.000000';
  const literal = extractComprobanteAttr(params.xmlRaw, 'Total');
  if (literal && /^\d+(\.\d+)?$/.test(literal)) return normalizeTotalLiteral(literal);
  const fb = Number(params.fallbackTotal);
  return Number.isFinite(fb) && fb >= 0 ? fb.toFixed(6) : '0.000000';
}

/** Normaliza un literal decimal a 6 decimales sin pasar por `Number` (evita errores de coma flotante). */
export function normalizeTotalLiteral(literal: string): string {
  const [intRaw, fracRaw = ''] = literal.split('.');
  const intPart = (intRaw || '0').replace(/^0+(?=\d)/, '');
  const frac = fracRaw.padEnd(6, '0').slice(0, 6);
  return `${intPart}.${frac}`;
}

const CDMX_DATE_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Mexico_City',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

/** Mes efectivo (ejercicio/periodo) del CFDI, igual que `enforce_period_lock()`: P/N usan fecha_pago; resto fecha en CDMX. */
export function resolveCfdiEffectivePeriod(row: {
  fecha?: string | null;
  fecha_pago?: string | null;
  tipo_comprobante?: string | null;
}): { ejercicio: number; periodo: number } | null {
  const tipo = String(row.tipo_comprobante || '').trim().toUpperCase();
  const pago = String(row.fecha_pago || '').trim();
  if ((tipo === 'P' || tipo === 'N') && /^\d{4}-\d{2}-\d{2}/.test(pago)) {
    return { ejercicio: Number(pago.slice(0, 4)), periodo: Number(pago.slice(5, 7)) };
  }
  const raw = String(row.fecha || '').trim();
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  const isUtcMidnight =
    d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
  const ymd = isUtcMidnight ? d.toISOString().slice(0, 10) : CDMX_DATE_FORMAT.format(d);
  return { ejercicio: Number(ymd.slice(0, 4)), periodo: Number(ymd.slice(5, 7)) };
}

export function periodKey(ejercicio: number, periodo: number): string {
  return `${ejercicio}-${periodo}`;
}

/** Extrae el valor de un nodo XML SOAP tratando `i:nil="true"` / `xsi:nil="true"` y tags vacíos como `null`. */
export function extractXmlTagValue(xml: string, tagName: string): string | null {
  const openPattern = new RegExp(`<(?:\\w+:)?${tagName}\\b([^>]*)\\/?>`, 'i');
  const openMatch = xml.match(openPattern);
  if (!openMatch) return null;
  if (/\b(?:\w+:)?nil\s*=\s*["']true["']/i.test(openMatch[1] || '')) return null;
  if (/\/\s*>$/.test(openMatch[0])) return null;
  const match = xml.match(
    new RegExp(`<(?:\\w+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:\\w+:)?${tagName}>`, 'i')
  );
  const val = match?.[1]?.trim();
  return val || null;
}

/** Normaliza ValidacionEFOS del SAT al código canónico compartido con el cliente. */
export function normalizeValidacionEfos(
  raw: string | null | undefined
): '100_PRESUNTO_O_DEFINITIVO_69B' | '200_LIMPIO' {
  const upper = String(raw ?? '').trim().toUpperCase();
  if (
    upper === '100' ||
    upper.startsWith('100_') ||
    upper.startsWith('100 -') ||
    upper.includes('PRESUNTO') ||
    upper.includes('DEFINITIV')
  ) {
    return '100_PRESUNTO_O_DEFINITIVO_69B';
  }
  return '200_LIMPIO';
}
