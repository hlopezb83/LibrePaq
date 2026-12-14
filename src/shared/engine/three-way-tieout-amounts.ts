import type { CfdiDocument } from '../types';
import { resolveDrPaidMxnForDiot } from './diot-txt';
import { sumCents, toCents } from './invariants-and-math';

export function getRate(doc: CfdiDocument): number {
  return doc.moneda && doc.moneda.toUpperCase() !== 'MXN' && (doc.tipoCambio || 1) > 0
    ? doc.tipoCambio
    : 1;
}

export function resolveDocBaseMxnCents(doc: CfdiDocument): number {
  const tc = getRate(doc);
  const tb = doc.taxBreakdown as (CfdiDocument['taxBreakdown'] & { baseNoObjeto?: number }) | undefined;
  if (tb) {
    const tbBase = tb.base16 + tb.base8 + tb.base0 + tb.baseExento + (tb.baseNoObjeto ?? 0);
    if (tbBase > 0) return toCents(tbBase * tc);
  }
  if (doc.tipoComprobante === 'P') {
    const grossCents =
      doc.relatedDocs && doc.relatedDocs.length > 0
        ? sumCents(doc.relatedDocs.map((dr) => resolveDrPaidMxnForDiot(dr, doc, tc)))
        : toCents(doc.total * tc);
    if (doc.subtotal > 0 && toCents(doc.subtotal * tc) <= grossCents) {
      return toCents(doc.subtotal * tc);
    }
    return Math.max(0, grossCents - toCents(doc.ivaTrasladado * tc));
  }
  return Math.max(0, toCents((doc.subtotal - (doc.descuento || 0)) * tc));
}

export function resolveDocIvaMxnCents(doc: CfdiDocument): number {
  const tc = getRate(doc);
  const tb = doc.taxBreakdown;
  if (tb && (tb.iva16 > 0 || tb.iva8 > 0)) {
    return toCents((tb.iva16 + tb.iva8) * tc);
  }
  return toCents((doc.ivaTrasladado || 0) * tc);
}

export function parseDocYearMonth(dateStr: string | null | undefined): { year: number; month: number } | null {
  const clean = (dateStr ?? '').trim();
  const match = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(clean);
  if (!match) return null;
  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  if (year < 1990 || year > 2100 || month < 1 || month > 12) return null;
  return { year, month };
}

export function isInTargetPeriod(doc: CfdiDocument, ejercicio: number, periodo: number, useAccrualDate = false): boolean {
  if (periodo < 1 || periodo > 12) return false;
  const effectiveDate = !useAccrualDate && doc.tipoComprobante === 'P' ? (doc.fechaPago || doc.fecha) : doc.fecha;
  const ym = parseDocYearMonth(effectiveDate);
  return Boolean(ym && ym.year === ejercicio && ym.month === periodo);
}

export function isOnOrBeforeTargetPeriod(doc: CfdiDocument, ejercicio: number, periodo: number): boolean {
  if (periodo < 1) return false;
  const effectivePeriod = Math.min(12, periodo);
  const effectiveDate = doc.tipoComprobante === 'P' ? (doc.fechaPago || doc.fecha) : doc.fecha;
  const ym = parseDocYearMonth(effectiveDate);
  if (!ym) return false;
  return ym.year < ejercicio || (ym.year === ejercicio && ym.month <= effectivePeriod);
}
