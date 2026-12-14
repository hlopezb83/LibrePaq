import type { CfdiDocument, CfdiRelatedDoc } from '../types';
import { fromCents, toCents } from './invariants-and-math';
export { type CxcCxpBankMatchInfo, findPossibleBankPaymentsForCxcCxp } from './cxc-cxp-bank-match';
export { type CxcCxpPartyStatementGroup, groupCxcCxpByCounterparty } from './cxc-cxp-party-statements';
import { resolveCurrencyRate } from './cxc-cxp-payment-valuation';
export { resolveCurrencyRate, diffCalendarDays, resolveDrPaymentInfo } from './cxc-cxp-payment-valuation';

export interface ParcialidadEntry {
  paymentUuid: string;
  fechaPago: string;
  numParcialidad: number;
  impPagadoMxn: number;
  impPagadoOrig?: number;
  impSaldoInsolutoDr?: number;
  drIsValidZero?: boolean;
  drCurrency?: string;
  paymentTc?: number;
  paymentCurrency?: string;
  isCreditNote?: boolean;
}

export function allocateCreditNoteEntries(
  doc: CfdiDocument,
  fechaPago: string,
  ppdByUuid: ReadonlyMap<string, CfdiDocument>,
  appliedMxnCentsByUuid: Map<string, number>,
  pushParcialidad: (targetUuid: string, entry: ParcialidadEntry) => void,
  cancelledInvoiceUuids?: ReadonlySet<string>
): void {
  const docCur = (doc.moneda || 'MXN').toUpperCase();
  const docRate = resolveCurrencyRate(doc);
  const rawDocs: CfdiRelatedDoc[] = doc.relatedDocs && doc.relatedDocs.length > 0
    ? doc.relatedDocs
    : doc.uuidRelacionado
      ? doc.uuidRelacionado
          .split(/[\s,;]+/)
          .map((u) => u.trim().toUpperCase())
          .filter(Boolean)
          .map((u): CfdiRelatedDoc => ({ idDocumento: u, numParcialidad: 0, impSaldoAnt: 0, impPagado: 0, impSaldoInsoluto: 0 }))
      : [];
  if (rawDocs.length === 0) return;

  const pushAllocated = (targetUuid: string, mxnCents: number, explicitOrig?: number) => {
    if (mxnCents <= 0) return;
    const targetDoc = ppdByUuid.get(targetUuid);
    const invCur = (targetDoc?.moneda || 'MXN').toUpperCase();
    const invRate = targetDoc ? resolveCurrencyRate(targetDoc) : 1;
    const paidOrig =
      explicitOrig !== undefined
        ? explicitOrig
        : invCur !== 'MXN'
          ? fromCents(Math.round(mxnCents / (docCur === invCur ? docRate : invRate)))
          : undefined;
    appliedMxnCentsByUuid.set(targetUuid, (appliedMxnCentsByUuid.get(targetUuid) ?? 0) + mxnCents);
    pushParcialidad(targetUuid, {
      paymentUuid: doc.uuid,
      fechaPago,
      numParcialidad: 0,
      impPagadoMxn: fromCents(mxnCents),
      impPagadoOrig: paidOrig,
      paymentTc: docRate,
      paymentCurrency: docCur,
      isCreditNote: true
    });
  };

  if (rawDocs.some((dr) => dr.impPagado > 0)) {
    for (const dr of rawDocs) {
      const targetUuid = (dr.idDocumento || '').trim().toUpperCase();
      if (!targetUuid || dr.impPagado <= 0 || cancelledInvoiceUuids?.has(targetUuid)) continue;
      const targetDoc = ppdByUuid.get(targetUuid);
      const drCur = (dr.monedaDr || docCur).toUpperCase();
      const drRate = drCur === docCur ? docRate : (targetDoc ? resolveCurrencyRate(targetDoc) : 1);
      const mxnCents = drCur === 'MXN' ? toCents(dr.impPagado) : Math.round(toCents(dr.impPagado) * drRate);
      const invCur = (targetDoc?.moneda || 'MXN').toUpperCase();
      pushAllocated(targetUuid, mxnCents, invCur !== 'MXN' && drCur === invCur ? dr.impPagado : undefined);
    }
    return;
  }

  const targetUuids = [...new Set(rawDocs.map((r) => (r.idDocumento || '').trim().toUpperCase()).filter((u) => Boolean(u) && !cancelledInvoiceUuids?.has(u)))];
  if (targetUuids.length === 0) return;
  const totalCreditMxnCents = Math.max(0, Math.round(toCents(doc.total) * docRate));
  if (totalCreditMxnCents <= 0) return;

  if (targetUuids.length === 1) {
    pushAllocated(targetUuids[0]!, totalCreditMxnCents);
    return;
  }

  const capacities = targetUuids.map((u) => {
    const inv = ppdByUuid.get(u);
    if (!inv) return 0;
    const origMxnCents = toCents(inv.total * resolveCurrencyRate(inv));
    return Math.max(0, origMxnCents - (appliedMxnCentsByUuid.get(u) ?? 0));
  });
  const totalCap = capacities.reduce((s, c) => s + c, 0);
  const allocs = new Array<number>(targetUuids.length).fill(0);

  if (totalCap > 0) {
    let assigned = 0;
    for (let i = 0; i < targetUuids.length; i += 1) {
      const share = Math.min(capacities[i]!, Math.floor((totalCreditMxnCents * capacities[i]!) / totalCap));
      allocs[i] = share;
      assigned += share;
    }
    let rem = totalCreditMxnCents - assigned;
    for (let i = 0; i < targetUuids.length && rem > 0; i += 1) {
      const room = Math.max(0, capacities[i]! - allocs[i]!);
      const add = Math.min(rem, room);
      allocs[i] = allocs[i]! + add;
      rem -= add;
    }
    if (rem > 0) allocs[targetUuids.length - 1] = allocs[targetUuids.length - 1]! + rem;
  } else {
    const base = Math.floor(totalCreditMxnCents / targetUuids.length);
    let rem = totalCreditMxnCents - base * targetUuids.length;
    for (let i = 0; i < targetUuids.length; i += 1) {
      allocs[i] = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem -= 1;
    }
  }

  for (let i = 0; i < targetUuids.length; i += 1) {
    pushAllocated(targetUuids[i]!, allocs[i]!);
  }
}
