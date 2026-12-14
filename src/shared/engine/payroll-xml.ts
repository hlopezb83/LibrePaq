import type { CfdiDocument } from '../types';
import { extractNominaOtrosPagos } from '../cfdi-xml';
import { parseCalendarDate } from '../date-utils';
import { stripXmlAddenda } from '../xml-utils';
import { fromCents, toCents } from './invariants-and-math';

/**
 * Extrae un atributo numérico de XML sin sensibilidad a mayúsculas/minúsculas (ignorando Addenda).
 */
export function extractAttrNumber(xmlRaw: string, attrName: string): number | null {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean) return null;
  const match = new RegExp(`(?:^|[\\s<])${attrName}\\s*=\\s*["']([0-9]+(?:\\.[0-9]+)?)["']`, 'i').exec(clean);
  if (!match?.[1]) return null;
  const val = Number.parseFloat(match[1]);
  return Number.isFinite(val) ? val : null;
}

/**
 * Suma todas las ocurrencias de un atributo numérico en los nodos de Nómina (ignorando Addenda).
 */
export function sumAttrNumber(xmlRaw: string, attrName: string): number | null {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean) return null;
  const re = new RegExp(`(?:^|[\\s<])${attrName}\\s*=\\s*["']([0-9]+(?:\\.[0-9]+)?)["']`, 'gi');
  let sumCents = 0;
  let found = false;
  let match: RegExpExecArray | null;
  while ((match = re.exec(clean)) !== null) {
    if (!match[1]) continue;
    const val = Number.parseFloat(match[1]);
    if (Number.isFinite(val)) {
      found = true;
      sumCents += toCents(val);
    }
  }
  return found ? fromCents(sumCents) : null;
}

/**
 * Extrae el atributo TipoNomina ('O' ordinaria, 'E' extraordinaria) del complemento Nómina 1.2.
 */
export function extractTipoNomina(xmlRaw: string): 'O' | 'E' {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean) return 'O';
  const match = /\bTipoNomina\s*=\s*["']([OE])["']/i.exec(clean);
  return match?.[1]?.toUpperCase() === 'E' ? 'E' : 'O';
}

/**
 * Suma ImporteGravado e ImporteExento de nodos <Percepcion> como respaldo cuando faltan totales.
 */
export function extractPercepcionesSumsFromXml(xmlRaw: string): { gravado: number | null; exento: number | null } {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean || !/Percepcion\b/i.test(clean)) return { gravado: null, exento: null };
  const tagRe = /<(?:[a-z0-9_]+:)?Percepcion\b([^>]*)\/?>/gi;
  let gravadoCents = 0;
  let exentoCents = 0;
  let hasGravado = false;
  let hasExento = false;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(clean)) !== null) {
    const attrs = match[1] ?? '';
    const gMatch = /\bImporteGravado\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
    if (gMatch?.[1]) {
      hasGravado = true;
      gravadoCents += toCents(Number.parseFloat(gMatch[1]));
    }
    const eMatch = /\bImporteExento\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
    if (eMatch?.[1]) {
      hasExento = true;
      exentoCents += toCents(Number.parseFloat(eMatch[1]));
    }
  }
  return {
    gravado: hasGravado ? fromCents(gravadoCents) : null,
    exento: hasExento ? fromCents(exentoCents) : null
  };
}

export function extractImssObreroFromXml(xmlRaw: string): number | null {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean || !/TipoDeduccion/i.test(clean)) return null;
  const tagRe = /<(?:[a-z0-9_]+:)?Deduccion\b([^>]*)\/?>/gi;
  let totalCents = 0;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(clean)) !== null) {
    const attrs = match[1] ?? '';
    if (!/TipoDeduccion\s*=\s*["']001["']/i.test(attrs)) continue;
    const impMatch = /\bImporte\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
    if (impMatch?.[1]) {
      totalCents += toCents(Number.parseFloat(impMatch[1]));
    }
  }
  return fromCents(totalCents);
}

export function extractSubsidioEmpleoDetails(xmlRaw: string): {
  subsidioEfectivo: number;
  subsidioCausado: number;
} {
  const clean = stripXmlAddenda(xmlRaw);
  if (!clean) return { subsidioEfectivo: 0, subsidioCausado: 0 };

  let causadoCents = 0;
  const subRe = /<(?:[a-z0-9_]+:)?SubsidioAlEmpleo\b([^>]*)\/?>/gi;
  let subMatch: RegExpExecArray | null;
  while ((subMatch = subRe.exec(clean)) !== null) {
    const attrs = subMatch[1] ?? '';
    const cMatch = /\bSubsidioCausado\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
    if (cMatch?.[1]) causadoCents += toCents(Number.parseFloat(cMatch[1]));
  }

  let efectivo: number;
  if (/<(?:[a-z0-9_]+:)?Otros?Pagos?\b/i.test(clean)) {
    const otroPagoRe = /<(?:[a-z0-9_]+:)?OtroPago\b([^>]*)\/?>/gi;
    let totalCents = 0;
    let match: RegExpExecArray | null;
    while ((match = otroPagoRe.exec(clean)) !== null) {
      const attrs = match[1] ?? '';
      if (!/TipoOtroPago\s*=\s*["']002["']/i.test(attrs)) continue;
      const impMatch = /\bImporte\s*=\s*["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs);
      if (impMatch?.[1]) totalCents += toCents(Number.parseFloat(impMatch[1]));
    }
    efectivo = fromCents(totalCents);
  } else {
    const otrosPagos = extractNominaOtrosPagos(clean);
    efectivo = otrosPagos > 0 ? otrosPagos : 0;
  }

  return {
    subsidioEfectivo: efectivo,
    subsidioCausado: fromCents(causadoCents)
  };
}

export function extractSubsidioEmpleo(xmlRaw: string): number {
  return extractSubsidioEmpleoDetails(xmlRaw).subsidioEfectivo;
}

export function filterPeriodNominaCfdis(cfdis: readonly CfdiDocument[], ejercicio: number, periodo: number): CfdiDocument[] {
  return cfdis.filter((c) => {
    const effectiveDate = c.fechaPago || c.fecha;
    if (c.statusSat !== 'VIGENTE' || c.tipoComprobante !== 'N' || c.direction !== 'EMITIDO' || !effectiveDate) return false;
    const { year, month } = parseCalendarDate(effectiveDate, 0, 0);
    return year === ejercicio && month === periodo;
  });
}
