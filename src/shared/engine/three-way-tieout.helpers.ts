import type { CfdiDocument, Company } from '../types';
import { deductIvaRetenidoFromBreakdownCents, getCfdiExchangeRate } from './cash-basis-fiscal.helper';
import { toCents } from './invariants-and-math';
export { isIvaAccount, isMonthlyIvaProvisionPoliza, detectManualIvaCauses } from './three-way-tieout-iva';
import { resolveDocBaseMxnCents, resolveDocIvaMxnCents, parseDocYearMonth, isInTargetPeriod, isOnOrBeforeTargetPeriod } from './three-way-tieout-amounts';
export { parseDocYearMonth } from './three-way-tieout-amounts';

export {
  detectCancelledCfdisWithLivePoliza,
  detectEfosDefinitivoWithLivePoliza,
  type CancelledCfdiWithLivePoliza
} from './three-way-tieout-poliza-checks';

export function computeSatAddPillar(
  cfdis: readonly CfdiDocument[],
  ejercicio: number,
  periodo: number,
  company?: Pick<Company, 'regimenFiscal' | 'rfc'>
) {
  let ingCents = 0;
  let gasCents = 0;
  let ivaTrasCents = 0;
  let ivaAcredCents = 0;
  let pendingCfdisCount = 0;

  const regimenClave = (company?.regimenFiscal || '601').slice(0, 3);
  const isPf = (company?.rfc || '').trim().length === 13;
  const isPmAccrual = company ? regimenClave !== '626' && !isPf : false;

  const ppdUuids = new Set<string>();
  const ppdPeriodByUuid = new Map<string, { year: number; month: number }>();
  const paidUuidsUpToPeriod = new Set<string>();
  const paidAfterPeriodUuids = new Set<string>();
  for (const doc of cfdis) {
    if (doc.excludedFromFiscalCalculation) continue;
    if (doc.statusSat === 'CANCELADO') continue;
    const upper = (doc.uuid || '').trim().toUpperCase();
    if (doc.metodoPago === 'PPD' && doc.tipoComprobante !== 'E' && upper) {
      ppdUuids.add(upper);
      const ym = parseDocYearMonth(doc.fecha);
      if (ym) ppdPeriodByUuid.set(upper, ym);
    }
    const onOrBefore = isOnOrBeforeTargetPeriod(doc, ejercicio, periodo);
    if (doc.tipoComprobante === 'P') {
      const targetSet = onOrBefore ? paidUuidsUpToPeriod : paidAfterPeriodUuids;
      if (doc.uuidRelacionado) {
        for (const rel of doc.uuidRelacionado.split(/[\s,;]+/)) {
          const clean = rel.trim().toUpperCase();
          if (clean) targetSet.add(clean);
        }
      }
      for (const dr of doc.relatedDocs ?? []) {
        if (dr.idDocumento) targetSet.add(dr.idDocumento.trim().toUpperCase());
      }
    } else if (onOrBefore && doc.metodoPago === 'PUE' && doc.tipoComprobante !== 'E' && upper) {
      paidUuidsUpToPeriod.add(upper);
    }
  }

  for (const doc of cfdis) {
    if (doc.excludedFromFiscalCalculation) continue;
    if (doc.statusSat === 'CANCELADO' || doc.tipoComprobante === 'T') continue;
    const inPeriodCash = isInTargetPeriod(doc, ejercicio, periodo, false);
    const inPeriodAccrual = isInTargetPeriod(doc, ejercicio, periodo, true);
    if (!inPeriodCash && !(isPmAccrual && inPeriodAccrual) && !(!isPmAccrual && inPeriodAccrual && doc.metodoPago === 'PPD')) continue;

    if (inPeriodCash && !doc.polizaId && toCents(doc.total) > 0) {
      pendingCfdisCount += 1;
    }

    if (doc.tipoComprobante === 'N') continue;
    const isCreditNote = doc.tipoComprobante === 'E';
    const sign = isCreditNote ? -1 : 1;
    const tc = getCfdiExchangeRate(doc);
    const baseCents = sign * resolveDocBaseMxnCents(doc);
    const ivaCents = sign * resolveDocIvaMxnCents(doc);
    // IVA acreditable (RECIBIDO) descuenta IVA retenido Art. 5-IV antes de aplicar proporción deducible
    const rawPct = Number(doc.deductiblePct ?? 100);
    const dedFactor = Number.isFinite(rawPct) ? Math.max(0, Math.min(100, rawPct)) / 100 : 1;
    let ivaAcredDocCents = ivaCents;
    if (doc.direction === 'RECIBIDO') {
      const tbIva = doc.taxBreakdown;
      const hasTbIva = tbIva && (tbIva.iva16 > 0 || tbIva.iva8 > 0);
      const i16Cents = hasTbIva ? toCents(tbIva.iva16 * tc) : toCents((doc.ivaTrasladado || 0) * tc);
      const i8Cents = hasTbIva ? toCents(tbIva.iva8 * tc) : 0;
      const afterRet = deductIvaRetenidoFromBreakdownCents(
        i16Cents,
        i8Cents,
        toCents(Math.max(0, doc.ivaRetenido || 0) * tc)
      );
      ivaAcredDocCents = Math.round(sign * (afterRet.i16 + afterRet.i8) * dedFactor);
    }

    // 1. Ingresos / Gastos: PM 601 usa devengado (I/E incl. PPD, sin P); RESICO/PF usa flujo (PUE+P-E)
    //    y alinea PPD emitido/recibido en mes M cobrado en M+1+ para evitar falsos ROJO contra 401/501/601 devengados.
    const docUpper = (doc.uuid || '').trim().toUpperCase();
    const includeAccrualBase =
      isPmAccrual && inPeriodAccrual && (doc.tipoComprobante === 'I' || doc.tipoComprobante === 'E');
    const includeResicoPpdDeferredBase =
      !isPmAccrual &&
      inPeriodAccrual &&
      doc.tipoComprobante === 'I' &&
      doc.metodoPago === 'PPD' &&
      Boolean(docUpper) &&
      paidAfterPeriodUuids.has(docUpper);

    let eligibleCash = false;
    let skipCashBaseForPriorPpd = false;
    if (inPeriodCash) {
      const isCashFlow = doc.metodoPago === 'PUE' || doc.tipoComprobante === 'P';
      if (isCashFlow && !isCreditNote) {
        eligibleCash = true;
        if (!isPmAccrual && doc.tipoComprobante === 'P') {
          const pRelUuids = [
            ...(doc.uuidRelacionado || '').split(/[\s,;]+/).map((u) => u.trim().toUpperCase()).filter(Boolean),
            ...(doc.relatedDocs ?? []).map((dr) => (dr.idDocumento || '').trim().toUpperCase()).filter(Boolean)
          ];
          skipCashBaseForPriorPpd =
            pRelUuids.length > 0 &&
            pRelUuids.every((u) => {
              const ym = ppdPeriodByUuid.get(u);
              return Boolean(ym && (ym.year < ejercicio || (ym.year === ejercicio && ym.month < periodo)));
            });
        }
      } else if (isCreditNote && doc.metodoPago !== 'PPD') {
        const relList = [
          ...(doc.uuidRelacionado || '')
            .split(/[\s,;]+/)
            .map((u) => u.trim().toUpperCase())
            .filter(Boolean),
          ...(doc.relatedDocs ?? [])
            .map((dr) => (dr.idDocumento || '').trim().toUpperCase())
            .filter(Boolean)
        ];
        eligibleCash = !relList.some((u) => ppdUuids.has(u) && !paidUuidsUpToPeriod.has(u));
      }
    }

    if (isPmAccrual ? includeAccrualBase : (eligibleCash && !skipCashBaseForPriorPpd) || includeResicoPpdDeferredBase) {
      if (doc.direction === 'EMITIDO') ingCents += baseCents;
      else gasCents += baseCents;
    }

    // 2. IVA (118/208): siempre sigue flujo de efectivo (PUE + REP - NC elegible)
    if (eligibleCash) {
      if (doc.direction === 'EMITIDO') ivaTrasCents += ivaCents;
      else ivaAcredCents += ivaAcredDocCents;
    }
  }

  return { ingCents, gasCents, ivaTrasCents, ivaAcredCents, pendingCfdisCount };
}
