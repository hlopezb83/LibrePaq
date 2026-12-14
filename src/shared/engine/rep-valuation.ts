import type { CfdiDocument, CfdiRelatedDoc, CfdiRelatedDocMeta } from '../types';
import { clampDeductiblePct } from './auto-poliza-deductible';
import type { AutoPolizaOverrides } from './auto-poliza-types';
import { toCents } from './invariants-and-math';
import { parseXmlTrasladoDrIvaMxnByDocIndex } from './rep-traslados-xml';

export interface ComputedRepDocEntry {
  docUuid: string; meta?: CfdiRelatedDocMeta; payMxnCents: number; histMxnCents: number;
  payIvaCents: number; histIvaCents: number; deductiblePct: number;
}

export interface ComputedRepBreakdown {
  counterpartyCents: number; hasForeignDoc: boolean; totalPayIvaCents: number; totalHistIvaCents: number;
  deductiblePayIvaCents: number; deductibleHistIvaCents: number; entries: ComputedRepDocEntry[];
}

export function resolveDrMxnAmounts(
  dr: CfdiRelatedDoc,
  headerCur: string,
  headerTc: number,
  origTc?: number
): { isForeign: boolean; payMxnCents: number; histMxnCents: number } {
  const pCur = (dr.pagoMoneda || headerCur).toUpperCase();
  const pTc = dr.pagoTipoCambio && dr.pagoTipoCambio > 0 ? dr.pagoTipoCambio : pCur !== 'MXN' ? headerTc : 1;
  const drCur = (dr.monedaDr || pCur).toUpperCase();
  const isForeign = drCur !== 'MXN' || pCur !== 'MXN';
  if (drCur === 'MXN') {
    const histMxn = toCents(dr.impPagado);
    // SAT Pagos 2.0: EquivalenciaDR = unidades de MonedaDR por 1 unidad de MonedaP.
    // Con MonedaP != MXN y MonedaDR == MXN: Monto(MonedaP) = ImpPagado / EquivalenciaDR.
    if (pCur !== 'MXN' && pTc > 0 && dr.equivalenciaDr && dr.equivalenciaDr > 0 && Math.abs(dr.equivalenciaDr - 1) >= 1e-6 && !dr.equivalenciaDrInvalida) {
      const payMxn = Math.round((histMxn / dr.equivalenciaDr) * pTc);
      return { isForeign, payMxnCents: payMxn, histMxnCents: histMxn };
    }
    return { isForeign, payMxnCents: histMxn, histMxnCents: histMxn };
  }
  const effectivePayRate = pCur === 'MXN' ? 1 : pTc;
  const payMxnCents =
    dr.equivalenciaDr && dr.equivalenciaDr > 0 && pCur !== drCur
      ? Math.round((toCents(dr.impPagado) / dr.equivalenciaDr) * effectivePayRate)
      : Math.round(toCents(dr.impPagado) * effectivePayRate);

  let histMxnCents: number;
  if (origTc && origTc > 0) {
    histMxnCents = Math.round(toCents(dr.impPagado) * origTc);
  } else if (dr.equivalenciaDr && dr.equivalenciaDr > 0 && Math.abs(dr.equivalenciaDr - 1) > 0.0001) {
    histMxnCents = Math.round((toCents(dr.impPagado) / dr.equivalenciaDr) * pTc);
  } else if (dr.pagoTipoCambio && dr.pagoTipoCambio > 0 && headerTc > 1 && Math.abs(dr.pagoTipoCambio - headerTc) > 0.0001) {
    histMxnCents = Math.round(toCents(dr.impPagado) * dr.pagoTipoCambio);
  } else {
    histMxnCents = Math.round(toCents(dr.impPagado) * pTc);
  }
  return { isForeign, payMxnCents, histMxnCents };
}

export function computeRepDocBreakdown(
  cfdi: CfdiDocument,
  totalCents: number,
  ivaCents: number,
  overrides?: AutoPolizaOverrides
): ComputedRepBreakdown {
  const docs = cfdi.relatedDocs;
  const headerCur = (cfdi.moneda || 'MXN').toUpperCase();
  const headerTc = headerCur !== 'MXN' && cfdi.tipoCambio > 0 ? cfdi.tipoCambio : 1;

  if (!docs || docs.length === 0) {
    const relKey = (cfdi.uuidRelacionado || '').trim().toUpperCase();
    const meta = relKey ? overrides?.relatedDocsMetaByUuid?.[relKey] : undefined;
    const origTc =
      meta?.tipoCambio ??
      (relKey ? overrides?.relatedOriginalTipoCambioByUuid?.[relKey] : undefined) ??
      overrides?.relatedOriginalTipoCambio;
    const counterpartyCents =
      headerCur !== 'MXN' && origTc && origTc > 0 ? Math.round(toCents(cfdi.total) * origTc) : totalCents;
    const pct = clampDeductiblePct(overrides?.deductiblePct ?? meta?.deductiblePct);
    const histIvaCents =
      ivaCents > 0 && totalCents > 0 && counterpartyCents !== totalCents
        ? Math.round(ivaCents * (counterpartyCents / totalCents))
        : ivaCents;
    return {
      counterpartyCents,
      hasForeignDoc: headerCur !== 'MXN',
      totalPayIvaCents: ivaCents,
      totalHistIvaCents: histIvaCents,
      deductiblePayIvaCents: Math.round((ivaCents * pct) / 100),
      deductibleHistIvaCents: Math.round((histIvaCents * pct) / 100),
      entries: []
    };
  }

  const xmlIvaByIdx = parseXmlTrasladoDrIvaMxnByDocIndex(cfdi.xmlRaw, headerCur, headerTc);
  const hasPerUuidOverrides = Boolean(overrides?.relatedDocsMetaByUuid || overrides?.relatedOriginalTipoCambioByUuid);
  let hasForeignDoc = false;
  let sumHistCents = 0;
  const rawEntries: Array<ComputedRepDocEntry & { rawIvaWeight: number }> = [];

  for (let i = 0; i < docs.length; i += 1) {
    const dr = docs[i]!;
    const docUuid = (dr.idDocumento || '').trim().toUpperCase();
    const meta = docUuid ? overrides?.relatedDocsMetaByUuid?.[docUuid] : undefined;
    const origTc =
      meta?.tipoCambio ??
      (docUuid ? overrides?.relatedOriginalTipoCambioByUuid?.[docUuid] : undefined) ??
      (docs.length === 1 || !hasPerUuidOverrides ? overrides?.relatedOriginalTipoCambio : undefined);
    const { isForeign, payMxnCents, histMxnCents } = resolveDrMxnAmounts(dr, headerCur, headerTc, origTc);
    if (isForeign) hasForeignDoc = true;
    sumHistCents += histMxnCents;

    let rawIvaWeight = xmlIvaByIdx.get(i) ?? -1;
    if (rawIvaWeight < 0 && meta?.ivaTrasladadoMxn !== undefined) {
      if (meta.ivaTrasladadoMxn <= 0) {
        rawIvaWeight = 0;
      } else if (meta.totalMxn && meta.totalMxn > 0) {
        const estHistIva = Math.round(toCents(meta.ivaTrasladadoMxn) * (histMxnCents / toCents(meta.totalMxn)));
        rawIvaWeight = histMxnCents > 0 ? Math.round(estHistIva * (payMxnCents / histMxnCents)) : estHistIva;
      }
    }
    rawEntries.push({
      docUuid,
      meta,
      payMxnCents,
      histMxnCents,
      payIvaCents: 0,
      histIvaCents: 0,
      deductiblePct: clampDeductiblePct(overrides?.deductiblePct ?? meta?.deductiblePct),
      rawIvaWeight
    });
  }

  const counterpartyCents =
    !hasForeignDoc || sumHistCents <= 0 || Math.abs(totalCents - sumHistCents) <= 5 ? totalCents : sumHistCents;

  if (ivaCents > 0 && rawEntries.length > 0) {
    const rawWeights = rawEntries.map((e) => (e.rawIvaWeight >= 0 ? e.rawIvaWeight : e.payMxnCents));
    const rawWeightSum = rawWeights.reduce((s, w) => s + w, 0);
    const weights = rawWeightSum > 0 ? rawWeights : rawEntries.map((e) => e.payMxnCents);
    const weightSum = weights.reduce((s, w) => s + w, 0);
    if (weightSum > 0) {
      let allocated = 0;
      const lastNonZeroIdx = weights.reduce((acc, w, idx) => (w > 0 ? idx : acc), -1);
      for (let i = 0; i < rawEntries.length; i += 1) {
        const entry = rawEntries[i]!;
        if (weights[i]! <= 0) {
          entry.payIvaCents = 0;
        } else if (i === lastNonZeroIdx) {
          entry.payIvaCents = Math.max(0, ivaCents - allocated);
        } else {
          entry.payIvaCents = Math.round(ivaCents * (weights[i]! / weightSum));
          allocated += entry.payIvaCents;
        }
        entry.histIvaCents =
          entry.payIvaCents > 0 && entry.payMxnCents > 0 && entry.histMxnCents !== entry.payMxnCents
            ? Math.round(entry.payIvaCents * (entry.histMxnCents / entry.payMxnCents))
            : entry.payIvaCents;
      }
    }
  }

  let totalPayIvaCents = 0;
  let totalHistIvaCents = 0;
  let deductiblePayIvaCents = 0;
  let deductibleHistIvaCents = 0;
  for (const e of rawEntries) {
    totalPayIvaCents += e.payIvaCents;
    totalHistIvaCents += e.histIvaCents;
    deductiblePayIvaCents += Math.round((e.payIvaCents * e.deductiblePct) / 100);
    deductibleHistIvaCents += Math.round((e.histIvaCents * e.deductiblePct) / 100);
  }
  return { counterpartyCents, hasForeignDoc, totalPayIvaCents, totalHistIvaCents, deductiblePayIvaCents, deductibleHistIvaCents, entries: rawEntries };
}
