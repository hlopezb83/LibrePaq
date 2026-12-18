import type { CfdiDocument } from '../types';
import { parseCalendarDate } from '../date-utils';
import { fromCents, toCents } from './invariants-and-math';
import { allocateCreditNoteEntries, resolveCurrencyRate, resolveDrPaymentInfo, type ParcialidadEntry } from './cxc-cxp-helpers';
import { collectCancelledInvoiceUuids, collectCancelledRepTargets } from './cxc-cxp-cancelled-rep';

export function indexPortfolioApplications(companyId: string, cfdis: readonly CfdiDocument[], asOfDate: string) {
  const companyCfdis = cfdis.filter(
    (c) => (!companyId || !c.companyId || c.companyId === companyId) && c.statusSat !== 'CANCELADO'
  );

  const cancelledRepTargets = collectCancelledRepTargets(cfdis, companyId);
  const cancelledInvoiceUuids = collectCancelledInvoiceUuids(cfdis, companyId);
  const ppdInvoices = companyCfdis.filter(
    (c) =>
      c.tipoComprobante === 'I' &&
      c.metodoPago === 'PPD' &&
      parseCalendarDate(c.fecha).isoDate <= asOfDate
  );
  const ppdByUuid = new Map<string, CfdiDocument>();
  for (const inv of ppdInvoices) {
    if (inv.uuid) ppdByUuid.set(inv.uuid.trim().toUpperCase(), inv);
  }

  const parcialidadesByUuid = new Map<string, ParcialidadEntry[]>();
  const appliedMxnCentsByUuid = new Map<string, number>();
  const pushParcialidad = (targetUuid: string, entry: ParcialidadEntry) => {
    const list = parcialidadesByUuid.get(targetUuid);
    if (list) list.push(entry);
    else parcialidadesByUuid.set(targetUuid, [entry]);
  };

  for (const doc of companyCfdis) {
    if (doc.tipoComprobante !== 'P') continue;
    if (doc.relatedDocs && doc.relatedDocs.length > 0) {
      const singleDoc = doc.relatedDocs.length === 1;
      for (const dr of doc.relatedDocs) {
        const drFechaPago = parseCalendarDate(dr.fechaPago ?? doc.fechaPago ?? doc.fecha).isoDate;
        if (drFechaPago > asOfDate) continue;
        const targetUuid = (dr.idDocumento || '').trim().toUpperCase();
        if (!targetUuid || cancelledInvoiceUuids.has(targetUuid)) continue;
        const targetDoc = ppdByUuid.get(targetUuid);
        const info = resolveDrPaymentInfo(doc, dr, targetDoc, singleDoc);
        const paidMxnCents = toCents(info.paidMxn);
        appliedMxnCentsByUuid.set(targetUuid, (appliedMxnCentsByUuid.get(targetUuid) ?? 0) + paidMxnCents);
        const isValidZero =
          dr.impSaldoInsoluto === 0 && (dr.impSaldoAnt <= 0 || dr.impPagado >= dr.impSaldoAnt - 0.01);
        pushParcialidad(targetUuid, {
          paymentUuid: doc.uuid,
          fechaPago: drFechaPago,
          numParcialidad: dr.numParcialidad || 1,
          impPagadoMxn: fromCents(paidMxnCents),
          impPagadoOrig: info.paidOrig !== undefined ? fromCents(toCents(info.paidOrig)) : undefined,
          impSaldoInsolutoDr: dr.impSaldoInsoluto,
          drIsValidZero: isValidZero,
          drCurrency: info.drCurrency,
          paymentTc: info.effectiveTc,
          paymentCurrency: info.paymentCurrency
        });
      }
    } else if (doc.uuidRelacionado) {
      const fechaPago = parseCalendarDate(doc.fechaPago || doc.fecha).isoDate;
      if (fechaPago > asOfDate) continue;
      const targetUuids = doc.uuidRelacionado
        .split(/[\s,;]+/)
        .map((u) => u.trim().toUpperCase())
        .filter((u) => u.length > 0 && !cancelledInvoiceUuids.has(u));
      if (targetUuids.length === 0) continue;
      const docCur = (doc.moneda || 'MXN').toUpperCase();
      const docRate = resolveCurrencyRate(doc);
      const totalPaidMxnCents = toCents(doc.total * docRate);
      const shareCents = Math.floor(totalPaidMxnCents / targetUuids.length);
      let remCents = totalPaidMxnCents - shareCents * targetUuids.length;
      for (const targetUuid of targetUuids) {
        const paidMxnCents = shareCents + (remCents > 0 ? 1 : 0);
        if (remCents > 0) remCents -= 1;
        const targetDoc = ppdByUuid.get(targetUuid);
        appliedMxnCentsByUuid.set(targetUuid, (appliedMxnCentsByUuid.get(targetUuid) ?? 0) + paidMxnCents);
        const invCur = (targetDoc?.moneda || 'MXN').toUpperCase();
        const paidOrig =
          invCur !== 'MXN'
            ? docCur === invCur
              ? fromCents(Math.round(paidMxnCents / docRate))
              : fromCents(Math.round(paidMxnCents / (targetDoc ? resolveCurrencyRate(targetDoc) : 1)))
            : undefined;
        pushParcialidad(targetUuid, {
          paymentUuid: doc.uuid,
          fechaPago,
          numParcialidad: 1,
          impPagadoMxn: fromCents(paidMxnCents),
          impPagadoOrig: paidOrig,
          paymentTc: docRate,
          paymentCurrency: docCur
        });
      }
    }
  }

  const notes = companyCfdis.filter((doc) => doc.tipoComprobante === 'E')
    .map((doc) => ({ doc, fechaPago: parseCalendarDate(doc.fechaPago || doc.fecha).isoDate }))
    .sort((a, b) => a.fechaPago.localeCompare(b.fechaPago) || a.doc.uuid.localeCompare(b.doc.uuid));
  for (const { doc, fechaPago } of notes) {
    if (fechaPago > asOfDate) continue;
    allocateCreditNoteEntries(doc, fechaPago, ppdByUuid, appliedMxnCentsByUuid, pushParcialidad, cancelledInvoiceUuids);
  }
  return { cancelledRepTargets, ppdInvoices, parcialidadesByUuid };
}
