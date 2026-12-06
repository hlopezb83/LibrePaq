import type {
  CfdiDocument,
  CxcCxpAgingBucket,
  CxcCxpAgingResponse,
  CxcCxpDocumentRow
} from '../types';
import { getTodayLocalIso, parseCalendarDate } from '../date-utils';
import { fromCents, sumCents, toCents } from './invariants-and-math';
import {
  allocateCreditNoteEntries,
  diffCalendarDays,
  resolveCurrencyRate,
  resolveDrPaymentInfo,
  type ParcialidadEntry
} from './cxc-cxp-helpers';
import { collectCancelledInvoiceUuids, collectCancelledRepTargets } from './cxc-cxp-cancelled-rep';

export interface CxcCxpDocumentRowWithFx extends CxcCxpDocumentRow {
  diferenciaCambiariaMxn?: number;
  diferenciaCambiariaRealizadaMxn?: number;
  diferenciaCambiariaNoRealizadaMxn?: number;
  saldoOriginalRestante?: number;
  overAppliedCreditMxn?: number;
}

function classifyBucket(daysPast: number): CxcCxpAgingBucket {
  if (daysPast <= 30) return '0_30';
  if (daysPast <= 60) return '31_60';
  if (daysPast <= 90) return '61_90';
  return '90_PLUS';
}

function emptyBuckets(): Record<CxcCxpAgingBucket, number> {
  return { '0_30': 0, '31_60': 0, '61_90': 0, '90_PLUS': 0 };
}

export function computeCxcCxpAging(params: {
  companyId: string;
  cfdis: readonly CfdiDocument[];
  asOfIso?: string;
}): CxcCxpAgingResponse & { overAppliedCreditMxn?: number } {
  const { companyId, cfdis, asOfIso = getTodayLocalIso() } = params;
  const asOfDate = parseCalendarDate(asOfIso).isoDate;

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

  for (const doc of companyCfdis) {
    if (doc.tipoComprobante !== 'E') continue;
    const fechaPago = parseCalendarDate(doc.fechaPago || doc.fecha).isoDate;
    if (fechaPago > asOfDate) continue;
    allocateCreditNoteEntries(doc, fechaPago, ppdByUuid, appliedMxnCentsByUuid, pushParcialidad, cancelledInvoiceUuids);
  }

  const cxcBucketsCents = emptyBuckets();
  const cxpBucketsCents = emptyBuckets();
  const cxcItems: CxcCxpDocumentRowWithFx[] = [];
  const cxpItems: CxcCxpDocumentRowWithFx[] = [];
  let totalOverAppliedCreditCents = 0;

  for (const inv of ppdInvoices) {
    const uuidUpper = (inv.uuid || '').trim().toUpperCase();
    const invCurrency = (inv.moneda || 'MXN').toUpperCase();
    const tc = resolveCurrencyRate(inv);
    const totalOriginalCents = toCents(inv.total * tc);
    const entries = [...(parcialidadesByUuid.get(uuidUpper) ?? [])].sort((a, b) => {
      const dateCmp = a.fechaPago.localeCompare(b.fechaPago);
      return dateCmp !== 0 ? dateCmp : a.numParcialidad - b.numParcialidad;
    });
    const totalPagadoCents = sumCents(entries.map((e) => e.impPagadoMxn));

    let saldoInsolutoCents: number;
    let fxDiffCents = 0;
    let fxRealizedCents = 0;
    let fxUnrealizedCents = 0;
    let remainingOrigCents: number | undefined;
    let overAppliedCreditCents = 0;
    const hasCreditNote = entries.some((e) => e.isCreditNote);

    if (invCurrency !== 'MXN') {
      const invOrigCents = toCents(inv.total);
      const paidOrigCents = sumCents(entries.map((e) => e.impPagadoOrig ?? 0));
      let remOrig = Math.max(0, invOrigCents - paidOrigCents);

      let minInsolutoOrigCents: number | undefined;
      // P1-09: si existe un REP cancelado ligado a esta factura, el saldo insoluto declarado por los
      // REP vigentes ya no es confiable (pudo calcularse sobre un pago cancelado): se usa solo la suma de pagos.
      const hasCancelledRep = cancelledRepTargets.has(uuidUpper);
      let latestPaymentTc = 0;
      for (const e of entries) {
        if (e.paymentCurrency === invCurrency && e.paymentTc && e.paymentTc > 0) {
          latestPaymentTc = e.paymentTc;
        }
        if (
          !hasCancelledRep &&
          e.drCurrency === invCurrency &&
          e.impSaldoInsolutoDr !== undefined &&
          (e.impSaldoInsolutoDr > 0 || e.drIsValidZero)
        ) {
          const insCents = Math.max(0, toCents(e.impSaldoInsolutoDr));
          minInsolutoOrigCents =
            minInsolutoOrigCents === undefined ? insCents : Math.min(minInsolutoOrigCents, insCents);
        }
      }
      if (minInsolutoOrigCents !== undefined) {
        remOrig = Math.min(remOrig, minInsolutoOrigCents);
      }
      remainingOrigCents = remOrig;
      // Valuación MXN: lo pagado queda a su TC histórico de pago (realizada); el remanente en divisa
      // se valúa al TC del último pago aplicado en esa moneda (o al TC del CFDI si no hay pagos).
      const effectiveRate = latestPaymentTc > 0 ? latestPaymentTc : tc;
      saldoInsolutoCents = remOrig <= 0 ? 0 : Math.round(remOrig * effectiveRate);
      if (hasCreditNote) {
        if (paidOrigCents > invOrigCents + 1) overAppliedCreditCents = Math.round((paidOrigCents - invOrigCents) * effectiveRate);
        else if (paidOrigCents === 0 && totalPagadoCents > totalOriginalCents + 1) overAppliedCreditCents = totalPagadoCents - totalOriginalCents;
      }
      const settledOrigCents = Math.max(0, invOrigCents - remOrig);
      fxRealizedCents = totalPagadoCents - Math.round(settledOrigCents * tc);
      fxUnrealizedCents = saldoInsolutoCents - Math.round(remOrig * tc);
      fxDiffCents = totalPagadoCents + saldoInsolutoCents - totalOriginalCents;
    } else {
      saldoInsolutoCents = Math.max(0, totalOriginalCents - totalPagadoCents);
      if (hasCreditNote && totalPagadoCents > totalOriginalCents + 1) {
        overAppliedCreditCents = totalPagadoCents - totalOriginalCents;
      }
    }

    if (saldoInsolutoCents <= 1 && overAppliedCreditCents <= 1) continue;
    if (overAppliedCreditCents > 1) totalOverAppliedCreditCents += overAppliedCreditCents;

    const invDate = parseCalendarDate(inv.fecha).isoDate;
    const daysPast = diffCalendarDays(invDate, asOfDate);
    const bucket = classifyBucket(daysPast);
    const serieFolio =
      inv.serie && inv.folio
        ? `${inv.serie}-${inv.folio}`
        : inv.folio || inv.serie || inv.uuid.slice(0, 8);

    const row: CxcCxpDocumentRowWithFx = {
      cfdiId: inv.id,
      uuid: inv.uuid,
      direction: inv.direction,
      rfc: inv.direction === 'EMITIDO' ? inv.receptorRfc : inv.emisorRfc,
      nombre: inv.direction === 'EMITIDO' ? inv.receptorNombre : inv.emisorNombre,
      serieFolio,
      fecha: invDate,
      moneda: invCurrency,
      tipoCambio: tc,
      totalOriginalMxn: fromCents(totalOriginalCents),
      totalPagadoMxn: fromCents(totalPagadoCents),
      saldoInsolutoMxn: fromCents(saldoInsolutoCents),
      daysPast,
      bucket,
      parcialidades: entries.map(({ paymentUuid, fechaPago, numParcialidad, impPagadoMxn }) => ({
        paymentUuid,
        fechaPago,
        numParcialidad,
        impPagadoMxn
      })),
      ...(overAppliedCreditCents > 1 ? { overAppliedCreditMxn: fromCents(overAppliedCreditCents) } : {}),
      ...(invCurrency !== 'MXN'
        ? {
            diferenciaCambiariaMxn: fromCents(fxDiffCents),
            diferenciaCambiariaRealizadaMxn: fromCents(fxRealizedCents),
            diferenciaCambiariaNoRealizadaMxn: fromCents(fxUnrealizedCents),
            saldoOriginalRestante: fromCents(remainingOrigCents ?? 0)
          }
        : {})
    };

    if (inv.direction === 'EMITIDO') {
      cxcItems.push(row);
      cxcBucketsCents[bucket] += saldoInsolutoCents;
    } else {
      cxpItems.push(row);
      cxpBucketsCents[bucket] += saldoInsolutoCents;
    }
  }

  cxcItems.sort((a, b) => b.daysPast - a.daysPast);
  cxpItems.sort((a, b) => b.daysPast - a.daysPast);

  const toBucketsMxn = (b: Record<CxcCxpAgingBucket, number>): Record<CxcCxpAgingBucket, number> => ({
    '0_30': fromCents(b['0_30']),
    '31_60': fromCents(b['31_60']),
    '61_90': fromCents(b['61_90']),
    '90_PLUS': fromCents(b['90_PLUS'])
  });

  return {
    companyId,
    asOfDate,
    cxcTotal: fromCents(sumCents(cxcItems.map((i) => i.saldoInsolutoMxn))),
    cxpTotal: fromCents(sumCents(cxpItems.map((i) => i.saldoInsolutoMxn))),
    cxcBuckets: toBucketsMxn(cxcBucketsCents),
    cxpBuckets: toBucketsMxn(cxpBucketsCents),
    cxcItems,
    cxpItems,
    ...(totalOverAppliedCreditCents > 1 ? { overAppliedCreditMxn: fromCents(totalOverAppliedCreditCents) } : {})
  };
}
