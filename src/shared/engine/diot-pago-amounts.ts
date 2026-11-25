import type { CfdiDocument, CfdiRelatedDoc, ThirdPartyRecord } from '../types';
import { fromCents, toCents } from './invariants-and-math';

/** Datos heredados del CFDI PPD original hacia el complemento de pago (REP) en la DIOT. */
export interface DiotInheritedPago {
  rate?: 16 | 8 | 0;
  exento?: boolean;
  deductiblePct?: number;
}

export function resolveDrPaidMxnForDiot(dr: CfdiRelatedDoc, doc: CfdiDocument, fallbackTc: number): number {
  const imp = Number(dr.impPagado || 0);
  if (imp <= 0) return 0;
  const monedaDr = dr.monedaDr?.toUpperCase();
  if (monedaDr === 'MXN') return imp;
  const pagoMoneda = (dr.pagoMoneda || doc.moneda || 'MXN').toUpperCase();
  if (pagoMoneda === 'MXN') {
    return monedaDr && monedaDr !== 'MXN' && dr.equivalenciaDr && dr.equivalenciaDr > 0 ? imp / dr.equivalenciaDr : imp;
  }
  if ((dr.pagoTipoCambio || 0) > 0) {
    const tcP = dr.pagoTipoCambio!;
    if (!monedaDr || monedaDr === pagoMoneda) return imp * tcP;
    return dr.equivalenciaDr && dr.equivalenciaDr > 0 ? (imp / dr.equivalenciaDr) * tcP : imp * tcP;
  }
  return doc.moneda && doc.moneda !== 'MXN' ? imp * fallbackTc : imp;
}

export function computePago20BasesWithoutBreakdown(
  doc: CfdiDocument,
  tc: number,
  concLower: string,
  thirdParty?: ThirdPartyRecord,
  inherited?: DiotInheritedPago
) {
  const drTotalMxn = (doc.relatedDocs ?? []).reduce((sum, dr) => sum + resolveDrPaidMxnForDiot(dr, doc, tc), 0);
  const rawTotalMxn = doc.total > 0 ? doc.total * tc : doc.subtotal * tc;
  const paidTotalMxn = drTotalMxn > 0 ? drTotalMxn : rawTotalMxn;
  if (paidTotalMxn <= 0) return { base16: 0, base8: 0, base0: 0, baseExenta: 0, ivaMxn: 0, paidTotalMxn: 0 };
  if (doc.ivaTrasladado > 0) {
    const ivaMxn = doc.ivaTrasladado * tc;
    const base = doc.subtotal > 0 ? doc.subtotal * tc : Math.max(0, paidTotalMxn - ivaMxn);
    const ratio = base > 0 ? ivaMxn / base : 0.16;
    return Math.abs(ratio - 0.08) < 0.015
      ? { base16: 0, base8: base, base0: 0, baseExenta: 0, ivaMxn, paidTotalMxn }
      : { base16: base, base8: 0, base0: 0, baseExenta: 0, ivaMxn, paidTotalMxn };
  }
  if (inherited?.exento) return { base16: 0, base8: 0, base0: 0, baseExenta: paidTotalMxn, ivaMxn: 0, paidTotalMxn };
  const rate = inherited?.rate ?? thirdParty?.tasaIvaDefault;
  if (rate === 0) return { base16: 0, base8: 0, base0: paidTotalMxn, baseExenta: 0, ivaMxn: 0, paidTotalMxn };
  if (concLower.includes('exento') && rate === undefined) {
    return { base16: 0, base8: 0, base0: 0, baseExenta: paidTotalMxn, ivaMxn: 0, paidTotalMxn };
  }
  const paidCents = toCents(paidTotalMxn);
  const div = rate === 8 ? 1.08 : 1.16;
  const baseCents = Math.round(paidCents / div);
  const ivaMxn = fromCents(paidCents - baseCents);
  return rate === 8
    ? { base16: 0, base8: fromCents(baseCents), base0: 0, baseExenta: 0, ivaMxn, paidTotalMxn }
    : { base16: fromCents(baseCents), base8: 0, base0: 0, baseExenta: 0, ivaMxn, paidTotalMxn };
}

export function applyIvaCreditability(rawIva: number, dedPct: number, prorationFactor: number) {
  if (rawIva <= 0) return { acreditable: 0, noDed: 0, prorrata: 0 };
  const afterDed = rawIva * (dedPct / 100);
  const acreditable = afterDed * prorationFactor;
  return { acreditable, noDed: Math.max(0, rawIva - afterDed), prorrata: Math.max(0, afterDed - acreditable) };
}
