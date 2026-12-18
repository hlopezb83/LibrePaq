import { splitRepPeriods } from './rep-periods';
import type { CfdiDocument, ThirdPartyRecord } from '../types';
import { parseCalendarDate } from '../date-utils';
import { buildEfos69bWarning, computeNominaDeductibleCents, deductIvaRetenidoFromBreakdownCents, extractBreakdownCents, getCfdiExchangeRate, resolveNonFixedAssetBaseCents, resolveRecibidoDeductiblePct, resolveRepBaseCents } from './cash-basis-fiscal.helper';
import { checkCfdi69BBlock } from './efos-69b-block';
import { collectCancelledInvoiceUuids } from './cxc-cxp-cancelled-rep';
import { resolveDrPaidMxnForDiot } from './diot-pago-amounts';
import { addPaidToUuidMap, creditNoteCapFactor } from './diot-pago-inheritance';
import { toCents } from './invariants-and-math';
import { classifyReceivedCfdiArt5 } from './cash-basis-article5';
import { type Efos69bWarning, type CashBasisFiscalParams } from './cash-basis-contracts';

export function accumulateCashFlows(params: CashBasisFiscalParams, esResicoPf: boolean, targetPeriod: number) {
  const { company, ejercicio, cfdis, polizaIdsInPeriod, rules, thirdParties } = params;
  const thirdPartyByRfc = new Map<string, ThirdPartyRecord>();
  for (const tp of thirdParties ?? []) {
    if (tp.rfc) thirdPartyByRfc.set(tp.rfc.trim().toUpperCase(), tp);
  }

  let pueIngCents = 0, repIngCents = 0, ncIngCents = 0, ingAcumCents = 0;
  let dedPerCents = 0, dedAcumCents = 0, retResico125Cents = 0;
  let isrRetFavorAcumCents = 0, isrRetFavorMesCents = 0;
  let ivaRetFavorCents = 0, ivaRetPagarCents = 0, isrRetPagarCents = 0;
  let emB16 = 0, emI16 = 0, emB8 = 0, emI8 = 0, emB0 = 0, emBEx = 0, emBNoObj = 0;
  let recIeps = 0;
  let recGravadoIvaCents = 0, recExentoIvaCents = 0, recMixtoOrDefaultIvaCents = 0;
  let hasEmitidosCashActivity = false, hasRecibidosCashActivity = false;
  let hasPayrollCashActivity = false, hasUnpaidPpdInScope = false;
  const efos69bWarnings: Efos69bWarning[] = [];

  const cfdiByUuid = new Map<string, CfdiDocument>();
  const ppdInvoiceUuids = new Set<string>();
  const paidMxnByUuid = new Map<string, number>();
  const cancelledInvoiceUuids = collectCancelledInvoiceUuids(cfdis, company.id);

  const { documents, dated } = splitRepPeriods(cfdis);
  for (const c of documents) {
    if (c.statusSat === 'CANCELADO') continue;
    if (c.direction === 'RECIBIDO' && c.tipoComprobante !== 'T') {
      const cal69 = parseCalendarDate(c.tipoComprobante === 'P' ? (c.fechaPago || c.fecha) : c.fecha, ejercicio, targetPeriod);
      if (cal69.year === ejercicio && cal69.month <= targetPeriod) {
        const tp = thirdPartyByRfc.get((c.emisorRfc || '').trim().toUpperCase());
        const blk = checkCfdi69BBlock(c, tp?.estatus69B);
        if (blk.severity === 'DEFINITIVO' || blk.severity === 'PRESUNTO') {
          efos69bWarnings.push(buildEfos69bWarning(c, blk.severity, blk.rfc));
        }
      }
    }
    const upperUuid = (c.uuid || '').trim().toUpperCase();
    if (upperUuid && !cfdiByUuid.has(upperUuid)) cfdiByUuid.set(upperUuid, c);
    if (c.tipoComprobante === 'I' && c.metodoPago === 'PPD') {
      if (upperUuid) ppdInvoiceUuids.add(upperUuid);
      const calPpd = parseCalendarDate(c.fecha, ejercicio, targetPeriod);
      if (calPpd.year === ejercicio && calPpd.month <= targetPeriod) {
        hasUnpaidPpdInScope = true;
      }
    } else if (c.tipoComprobante === 'P') {
      const calP = parseCalendarDate(c.fechaPago || c.fecha, ejercicio, targetPeriod);
      if (calP.year < ejercicio || (calP.year === ejercicio && calP.month <= targetPeriod)) {
        const fallbackTc = getCfdiExchangeRate(c);
        if (c.relatedDocs && c.relatedDocs.length > 0) {
          for (const dr of c.relatedDocs) {
            const clean = (dr.idDocumento || '').trim().toUpperCase();
            if (clean) addPaidToUuidMap(paidMxnByUuid, clean, resolveDrPaidMxnForDiot(dr, c, fallbackTc));
          }
        } else {
          const uuids = (c.uuidRelacionado || '').split(/[\s,;]+/).map((u) => u.trim().toUpperCase()).filter(Boolean);
          const perUuidMxn = uuids.length > 0 ? Math.max(0, (c.total > 0 ? c.total : c.subtotal) * fallbackTc) / uuids.length : 0;
          for (const clean of uuids) addPaidToUuidMap(paidMxnByUuid, clean, perUuidMxn);
        }
      }
    }
  }

  for (const doc of documents) {
    if (doc.statusSat === 'CANCELADO') continue;
    if (doc.tipoComprobante === 'T') continue;
    if (doc.tipoComprobante === 'N') {
      if (doc.direction !== 'EMITIDO') continue;
      const calN = parseCalendarDate(doc.fechaPago || doc.fecha, ejercicio, targetPeriod);
      const inPolizaN = Boolean(polizaIdsInPeriod && doc.polizaId && polizaIdsInPeriod.has(doc.polizaId));
      if (!inPolizaN && (calN.year !== ejercicio || calN.month > targetPeriod)) continue;
      const tcN = getCfdiExchangeRate(doc);
      const nominaCents = computeNominaDeductibleCents(doc, tcN);
      const retIsrNCents = Math.max(0, toCents((doc.isrRetenido || 0) * tcN));
      if (nominaCents <= 0 && retIsrNCents <= 0) continue;
      hasPayrollCashActivity = true;
      if (!esResicoPf) dedAcumCents += nominaCents;
      const inPeriodN = polizaIdsInPeriod && doc.polizaId ? inPolizaN : calN.month === targetPeriod;
      if (inPeriodN) {
        if (!esResicoPf) dedPerCents += nominaCents;
        isrRetPagarCents += retIsrNCents;
      }
      continue;
    }
    if (doc.tipoComprobante === 'I' && doc.metodoPago === 'PPD') continue;
    if (doc.tipoComprobante === 'P' || doc.tipoComprobante === 'E') {
      const relList = [
        ...(doc.uuidRelacionado || '').split(/[\s,;]+/).map((u) => u.trim().toUpperCase()).filter(Boolean),
        ...(doc.relatedDocs ?? []).map((dr) => (dr.idDocumento || '').trim().toUpperCase()).filter(Boolean)
      ];
      if (relList.length > 0 && relList.every((u) => cancelledInvoiceUuids.has(u))) continue;
      if (doc.tipoComprobante === 'E' && doc.metodoPago === 'PPD') continue;
    }

    const effectiveDate = doc.tipoComprobante === 'P' ? (doc.fechaPago || doc.fecha) : doc.fecha;
    const cal = parseCalendarDate(effectiveDate, ejercicio, targetPeriod);
    const inPoliza = Boolean(!dated.has(doc) && polizaIdsInPeriod && doc.polizaId && polizaIdsInPeriod.has(doc.polizaId));
    if (!inPoliza && (cal.year !== ejercicio || cal.month > targetPeriod)) continue;
    const inPeriod = !dated.has(doc) && polizaIdsInPeriod && doc.polizaId ? inPoliza : cal.month === targetPeriod;

    const tc = getCfdiExchangeRate(doc);
    const isCreditNote = doc.tipoComprobante === 'E';
    const docTotalMxn = Math.max(0, (doc.total > 0 ? doc.total : Math.max(0, doc.subtotal - (doc.descuento || 0))) * tc);
    const capScale = isCreditNote ? creditNoteCapFactor(doc, ppdInvoiceUuids, paidMxnByUuid, docTotalMxn) : 1;
    if (isCreditNote && capScale <= 0) continue;
    const scaleC = (cents: number) => (capScale < 1 ? Math.round(cents * capScale) : cents);
    const sign = isCreditNote ? -1 : 1;
    const rawBaseCents =
      doc.tipoComprobante === 'P'
        ? resolveRepBaseCents(doc, tc)
        : Math.max(0, toCents((doc.subtotal - (doc.descuento || 0)) * tc));
    const baseCents = scaleC(rawBaseCents);
    const scaleBd = (bd: ReturnType<typeof extractBreakdownCents>) =>
      capScale < 1
        ? { b16: scaleC(bd.b16), i16: scaleC(bd.i16), b8: scaleC(bd.b8), i8: scaleC(bd.i8), b0: scaleC(bd.b0), bEx: scaleC(bd.bEx), bNoObj: scaleC(bd.bNoObj), ieps: scaleC(bd.ieps) }
        : bd;

    if (doc.direction === 'EMITIDO') {
      hasEmitidosCashActivity = true;
      ingAcumCents += sign * baseCents;
      isrRetFavorAcumCents += sign * scaleC(toCents(doc.isrRetenido * tc));
      if (inPeriod) {
        if (doc.tipoComprobante === 'P') repIngCents += baseCents;
        else if (isCreditNote) ncIngCents += baseCents;
        else pueIngCents += baseCents;

        const retMes = sign * scaleC(toCents(doc.isrRetenido * tc));
        isrRetFavorMesCents += retMes;
        if (esResicoPf) retResico125Cents += retMes;
        ivaRetFavorCents += sign * scaleC(toCents(doc.ivaRetenido * tc));
        const bd = scaleBd(extractBreakdownCents(doc, rawBaseCents, tc));
        emB16 += sign * bd.b16;
        emI16 += sign * bd.i16;
        emB8 += sign * bd.b8;
        emI8 += sign * bd.i8;
        emB0 += sign * bd.b0;
        emBEx += sign * bd.bEx;
        emBNoObj += sign * bd.bNoObj;
      }
    } else if (doc.direction === 'RECIBIDO') {
      hasRecibidosCashActivity = true;
      const nonFixedBaseCents = resolveNonFixedAssetBaseCents(doc, baseCents, cfdiByUuid);
      const dedPct = resolveRecibidoDeductiblePct(doc, rules, thirdPartyByRfc);
      const dedBaseCents =
        nonFixedBaseCents === 0
          ? 0
          : dedPct === 100
            ? nonFixedBaseCents
            : Math.round((nonFixedBaseCents * dedPct) / 100);
      dedAcumCents += sign * dedBaseCents;
      if (inPeriod) {
        dedPerCents += sign * dedBaseCents;
        const docIvaRetCents = scaleC(toCents(doc.ivaRetenido * tc));
        ivaRetPagarCents += sign * docIvaRetCents;
        isrRetPagarCents += sign * scaleC(toCents(doc.isrRetenido * tc));
        const bd = scaleBd(extractBreakdownCents(doc, rawBaseCents, tc));
        const afterRet = deductIvaRetenidoFromBreakdownCents(bd.i16, bd.i8, docIvaRetCents);
        const scaledI16 = dedPct === 100 ? afterRet.i16 : Math.round((afterRet.i16 * dedPct) / 100);
        const scaledI8 = dedPct === 100 ? afterRet.i8 : Math.round((afterRet.i8 * dedPct) / 100);
        recIeps += sign * bd.ieps;
        const docIvaNetCents = sign * (scaledI16 + scaledI8);
        const docTp = thirdPartyByRfc.get((doc.emisorRfc || '').trim().toUpperCase());
        const art5Class = classifyReceivedCfdiArt5(doc, true, cfdiByUuid, docTp);
        if (art5Class === 'GRAVADO') recGravadoIvaCents += docIvaNetCents;
        else if (art5Class === 'EXENTO') recExentoIvaCents += docIvaNetCents;
        else recMixtoOrDefaultIvaCents += docIvaNetCents;
      }
    }
  }
  return {
    pueIngCents, repIngCents, ncIngCents, ingAcumCents, dedPerCents, dedAcumCents,
    retResico125Cents, isrRetFavorAcumCents, isrRetFavorMesCents, ivaRetFavorCents,
    ivaRetPagarCents, isrRetPagarCents, emB16, emI16, emB8, emI8, emB0, emBEx, emBNoObj, recIeps,
    recGravadoIvaCents, recExentoIvaCents, recMixtoOrDefaultIvaCents, hasEmitidosCashActivity,
    hasRecibidosCashActivity, hasPayrollCashActivity, hasUnpaidPpdInScope, efos69bWarnings
  };
}
