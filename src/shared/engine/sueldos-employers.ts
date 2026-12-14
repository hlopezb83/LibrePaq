import type { CfdiDocument } from '../types';
import { fromCents, toCents } from './invariants-and-math';
import { type NominaEmployerSummary } from './sueldos-605.types';

export function parseNominaXmlTotals(
  xmlRaw?: string | null,
  fallbackSubtotal = 0,
  fallbackIsrRetenido = 0
): { gravado: number; exento: number; totalPercepciones: number; isrRetenido: number } {
  const xml = typeof xmlRaw === 'string' ? xmlRaw : '';
  if (!xml) {
    const sub = fromCents(Math.max(0, toCents(fallbackSubtotal)));
    return { gravado: sub, exento: 0, totalPercepciones: sub, isrRetenido: fromCents(Math.max(0, toCents(fallbackIsrRetenido))) };
  }
  let gravadoCents = 0;
  let exentoCents = 0;
  for (const m of xml.matchAll(/<(?:[\w-]+:)?Percepciones\b([^>]*)>/gi)) {
    const attrs = m[1] || '';
    const gMatch = attrs.match(/TotalGravado=["']([0-9]+(?:\.[0-9]+)?)["']/i);
    const eMatch = attrs.match(/TotalExento=["']([0-9]+(?:\.[0-9]+)?)["']/i);
    if (gMatch?.[1]) gravadoCents += toCents(Number.parseFloat(gMatch[1]));
    if (eMatch?.[1]) exentoCents += toCents(Number.parseFloat(eMatch[1]));
  }
  let isrCents = 0;
  for (const m of xml.matchAll(/<(?:[\w-]+:)?Deduccion\b([^>]*)/gi)) {
    const attrs = m[1] || '';
    if (/TipoDeduccion=["']002["']/i.test(attrs)) {
      const imp = attrs.match(/Importe=["']([0-9]+(?:\.[0-9]+)?)["']/i);
      if (imp?.[1]) isrCents += toCents(Number.parseFloat(imp[1]));
    }
  }
  if (gravadoCents === 0 && exentoCents === 0 && fallbackSubtotal > 0) {
    gravadoCents = toCents(fallbackSubtotal);
  }
  if (isrCents === 0 && fallbackIsrRetenido > 0) {
    isrCents = toCents(fallbackIsrRetenido);
  }
  return {
    gravado: fromCents(gravadoCents),
    exento: fromCents(exentoCents),
    totalPercepciones: fromCents(gravadoCents + exentoCents),
    isrRetenido: fromCents(isrCents)
  };
}

export function aggregateEmployers(activeYearCfdis: readonly CfdiDocument[]) {
  const employerMap = new Map<string, { rfc: string; nombre: string; recibosCount: number; gravadoCents: number; exentoCents: number; isrCents: number }>();
  let totalGravadoCents = 0;
  let totalExentoCents = 0;
  let totalIsrNominaCents = 0;
  let recibosCount = 0;

  for (const c of activeYearCfdis) {
    if (c.tipoComprobante !== 'N' || c.direction !== 'RECIBIDO') continue;
    recibosCount += 1;
    const parsed = parseNominaXmlTotals(c.xmlRaw, c.subtotal, c.isrRetenido);
    const gCents = toCents(parsed.gravado);
    const eCents = toCents(parsed.exento);
    const iCents = toCents(parsed.isrRetenido);
    totalGravadoCents += gCents;
    totalExentoCents += eCents;
    totalIsrNominaCents += iCents;

    const rfc = (c.emisorRfc || 'SIN_RFC').trim().toUpperCase();
    const cur = employerMap.get(rfc) ?? {
      rfc,
      nombre: c.emisorNombre || rfc,
      recibosCount: 0,
      gravadoCents: 0,
      exentoCents: 0,
      isrCents: 0
    };
    cur.recibosCount += 1;
    cur.gravadoCents += gCents;
    cur.exentoCents += eCents;
    cur.isrCents += iCents;
    employerMap.set(rfc, cur);
  }

  const employers: NominaEmployerSummary[] = Array.from(employerMap.values())
    .map((e) => ({
      rfc: e.rfc,
      nombre: e.nombre,
      recibosCount: e.recibosCount,
      gravado: fromCents(e.gravadoCents),
      exento: fromCents(e.exentoCents),
      totalPercepciones: fromCents(e.gravadoCents + e.exentoCents),
      isrRetenido: fromCents(e.isrCents)
    }))
    .sort((a, b) => b.totalPercepciones - a.totalPercepciones);
  return { totalGravadoCents, totalExentoCents, totalIsrNominaCents, recibosCount, employers };
}
