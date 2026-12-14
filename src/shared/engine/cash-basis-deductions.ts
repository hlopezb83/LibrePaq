import type { CfdiDocument, ThirdPartyRecord } from '../types';
import type { AccountingRuleRecord } from '../types/accounting-rules.types';
import { extractNominaOtrosPagos } from '../cfdi-xml';
import { stripXmlAddenda } from '../xml-utils';
import { fromCents, toCents } from './invariants-and-math';
import { extractPercepcionesSumsFromXml, sumAttrNumber } from './payroll-summary-helpers';

/**
 * Extrae el Subsidio al Empleo (crédito fiscal no deducible) de un CFDI de Nómina 1.2.
 * Cuando existen nodos <OtroPago>, suma únicamente TipoOtroPago="002"; sin nodos, usa TotalOtrosPagos.
 */
export function extractNominaSubsidioCents(xmlRaw: string, tc: number): number {
  const clean = stripXmlAddenda(xmlRaw || '');
  if (!clean) return 0;
  if (/<(?:[a-z0-9_]+:)?OtroPago\b/i.test(clean)) {
    const otroRe = /<(?:[a-z0-9_]+:)?OtroPago\b([^>]*)\/?>/gi;
    let totalCents = 0;
    let m: RegExpExecArray | null;
    while ((m = otroRe.exec(clean)) !== null) {
      const attrs = m[1] ?? '';
      if (!/TipoOtroPago=["']002["']/i.test(attrs)) continue;
      const imp = Number.parseFloat(/Importe=["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(attrs)?.[1] ?? '0') || 0;
      if (imp > 0) totalCents += Math.round(toCents(imp) * tc);
    }
    return totalCents;
  }
  const otrosPagos = extractNominaOtrosPagos(clean);
  return otrosPagos > 0 ? Math.round(toCents(otrosPagos) * tc) : 0;
}

/**
 * Deducción fiscal de nómina (Art. 28 fracc. XXX LISR):
 * - Con XML estructurado (`TotalGravado`/`TotalExento`, `<Percepcion>` o `TotalPercepciones`),
 *   aplica `TotalGravado + TotalExento * 0.53`, excluyendo cualquier `OtroPago` (002 o != 002).
 * - Sin XML estructurado, conserva el fallback `subtotal - subsidio(002)`.
 */
export function computeNominaDeductibleCents(doc: CfdiDocument, tc: number): number {
  const clean = stripXmlAddenda(doc.xmlRaw || '');
  const rawGravado = clean ? sumAttrNumber(clean, 'TotalGravado') : null;
  const rawExento = clean ? sumAttrNumber(clean, 'TotalExento') : null;
  const rawPercep = clean ? sumAttrNumber(clean, 'TotalPercepciones') : null;
  const percepSums = clean ? extractPercepcionesSumsFromXml(clean) : { gravado: null, exento: null };
  const hasStructured =
    rawGravado !== null || rawExento !== null || rawPercep !== null || percepSums.gravado !== null || percepSums.exento !== null;

  if (!hasStructured) {
    const rawNominaCents = Math.max(0, toCents((doc.subtotal > 0 ? doc.subtotal : doc.total) * tc));
    const subsidioNominaCents = Math.min(rawNominaCents, extractNominaSubsidioCents(doc.xmlRaw, tc));
    return Math.max(0, rawNominaCents - subsidioNominaCents);
  }

  let gravado: number;
  let exento = 0;
  if (rawGravado !== null || rawExento !== null) {
    if (rawGravado !== null && rawExento !== null) {
      gravado = rawGravado;
      exento = rawExento;
    } else if (rawGravado !== null) {
      gravado = rawGravado;
      exento = rawPercep !== null ? Math.max(0, fromCents(toCents(rawPercep) - toCents(rawGravado))) : (percepSums.exento ?? 0);
    } else {
      exento = rawExento!;
      gravado = rawPercep !== null ? Math.max(0, fromCents(toCents(rawPercep) - toCents(exento))) : (percepSums.gravado ?? 0);
    }
  } else if (percepSums.gravado !== null || percepSums.exento !== null) {
    gravado = percepSums.gravado ?? (rawPercep !== null ? Math.max(0, fromCents(toCents(rawPercep) - toCents(percepSums.exento ?? 0))) : 0);
    exento = percepSums.exento ?? (rawPercep !== null ? Math.max(0, fromCents(toCents(rawPercep) - toCents(gravado))) : 0);
  } else {
    gravado = rawPercep ?? 0;
  }

  const gravadoCents = Math.max(0, toCents(gravado * tc));
  const exentoCents = Math.max(0, toCents(exento * tc));
  return gravadoCents + Math.round(exentoCents * 0.53);
}

export function buildEfos69bWarning(
  c: CfdiDocument,
  severity: 'DEFINITIVO' | 'PRESUNTO',
  rfc: string
): { uuid: string; rfc: string; severity: 'DEFINITIVO' | 'PRESUNTO'; fecha: string; total: number; message: string } {
  return {
    uuid: c.uuid,
    rfc,
    severity,
    fecha: c.fecha,
    total: c.total,
    message:
      severity === 'DEFINITIVO'
        ? `EFOS DEFINITIVO (Art. 69-B CFF): RFC ${rfc} en CFDI ${c.uuid}. Requiere respaldo documental de materialidad para sostener deducción ISR e IVA acreditable.`
        : `EFOS PRESUNTO (Art. 69-B CFF): RFC ${rfc} en CFDI ${c.uuid}. En proceso de desvirtuación; documenta materialidad y revisa publicación en DOF/SAT.`
  };
}

export function resolveRecibidoDeductiblePct(
  doc: CfdiDocument,
  rules?: readonly AccountingRuleRecord[],
  thirdPartyByRfc?: ReadonlyMap<string, ThirdPartyRecord>
): number {
  if (doc.deductiblePct !== undefined && Number.isFinite(Number(doc.deductiblePct))) {
    return Math.max(0, Math.min(100, Number(doc.deductiblePct)));
  }
  if (rules && rules.length > 0) {
    const rfc = doc.emisorRfc.trim().toUpperCase();
    const clave = (doc.claveProdServ || '').trim();
    const uso = (doc.usoCfdi || '').trim().toUpperCase();
    const sorted = [...rules]
      .filter((r) => r.direction === 'RECIBIDO')
      .sort((a, b) => a.priority - b.priority);
    for (const r of sorted) {
      if (r.matchRfc && r.matchRfc.trim().toUpperCase() !== rfc) continue;
      if (r.matchClaveProdServ && r.matchClaveProdServ.trim() !== clave) continue;
      if (r.matchUsoCfdi && r.matchUsoCfdi.trim().toUpperCase() !== uso) continue;
      return Math.max(0, Math.min(100, Number(r.deductiblePct ?? 100)));
    }
  }
  const tp = thirdPartyByRfc?.get(doc.emisorRfc.trim().toUpperCase()) as
    | (ThirdPartyRecord & { deductiblePct?: number })
    | undefined;
  if (tp?.deductiblePct !== undefined && Number.isFinite(Number(tp.deductiblePct))) {
    return Math.max(0, Math.min(100, Number(tp.deductiblePct)));
  }
  return 100;
}
