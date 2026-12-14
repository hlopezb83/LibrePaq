import type { CfdiDocument } from '../types';
import { parseCalendarDate } from '../date-utils';
import type { UsdMonetaryItemInput } from './fiscal.engine';
import { fromCents, toCents } from './invariants-and-math';

export function resolveOpenUsdPpdCfdis(
  cfdis: readonly CfdiDocument[],
  ejercicio: number,
  periodo: number
): UsdMonetaryItemInput[] {
  const targetPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  const isOnOrBeforeCutoff = (fecha: string): boolean => {
    const cal = parseCalendarDate(fecha, ejercicio, targetPeriod);
    return cal.year < ejercicio || (cal.year === ejercicio && cal.month <= targetPeriod);
  };

  const usdPpdDocs = cfdis.filter(
    (c) =>
      c.moneda?.toUpperCase() === 'USD' &&
      c.statusSat !== 'CANCELADO' &&
      c.metodoPago === 'PPD' &&
      (c.tipoComprobante === 'I' ||
        (c.tipoComprobante === 'E' && !c.uuidRelacionado && !(c.relatedDocs && c.relatedDocs.length > 0))) &&
      isOnOrBeforeCutoff(c.fecha)
  );
  const usdByUuid = new Map<string, CfdiDocument>();
  for (const doc of usdPpdDocs) {
    const key = (doc.uuid || '').trim().toUpperCase();
    if (key) usdByUuid.set(key, doc);
  }

  const settledUsdCents = new Map<string, number>();
  const minInsolutoCents = new Map<string, number>();
  const addSettled = (uuid: string, cents: number) => {
    if (!uuid || cents <= 0) return;
    settledUsdCents.set(uuid, (settledUsdCents.get(uuid) ?? 0) + cents);
  };

  for (const c of cfdis) {
    if (c.statusSat === 'CANCELADO') continue;
    if (c.tipoComprobante !== 'P' && c.tipoComprobante !== 'E') continue;
    const effDate = c.tipoComprobante === 'P' ? (c.fechaPago || c.fecha) : c.fecha;
    if (!isOnOrBeforeCutoff(effDate)) continue;

    if (c.relatedDocs && c.relatedDocs.length > 0) {
      for (const dr of c.relatedDocs) {
        const targetUuid = (dr.idDocumento || '').trim().toUpperCase();
        if (!targetUuid) continue;
        const drCur = (dr.monedaDr || 'USD').toUpperCase();
        const targetInv = usdByUuid.get(targetUuid);
        const invTc = targetInv && targetInv.tipoCambio > 1 ? targetInv.tipoCambio : 1;
        const pCur = (dr.pagoMoneda || c.moneda || 'MXN').toUpperCase();
        let paidUsdCents = 0;
        if (drCur === 'USD') {
          paidUsdCents = toCents(dr.impPagado);
        } else if (drCur === 'MXN') {
          const canUsePagoRate = pCur === 'USD' || pCur === 'MXN';
          const eqRate =
            canUsePagoRate && dr.equivalenciaDr && dr.equivalenciaDr > 0 && (pCur === 'USD' || dr.equivalenciaDr > 1)
              ? dr.equivalenciaDr
              : 0;
          const pagoTc = canUsePagoRate && dr.pagoTipoCambio && dr.pagoTipoCambio > 1 ? dr.pagoTipoCambio : 0;
          const usdRate = eqRate > 0 ? eqRate : pagoTc > 0 ? pagoTc : invTc;
          paidUsdCents = usdRate > 0 ? toCents(dr.impPagado / usdRate) : 0;
        } else if (pCur === 'USD' && dr.equivalenciaDr && dr.equivalenciaDr > 0) {
          paidUsdCents = toCents(dr.impPagado / dr.equivalenciaDr);
        } else if (dr.equivalenciaDr && dr.equivalenciaDr > 0 && dr.pagoTipoCambio && dr.pagoTipoCambio > 0 && invTc > 0) {
          paidUsdCents = toCents(((dr.impPagado / dr.equivalenciaDr) * dr.pagoTipoCambio) / invTc);
        } else if (dr.pagoTipoCambio && dr.pagoTipoCambio > 0 && invTc > 0) {
          paidUsdCents = toCents((dr.impPagado * dr.pagoTipoCambio) / invTc);
        }
        addSettled(targetUuid, paidUsdCents);

        if (c.tipoComprobante === 'P' && drCur === 'USD' && dr.impSaldoInsoluto !== undefined) {
          const isValidZero =
            dr.impSaldoInsoluto === 0 && (dr.impSaldoAnt <= 0 || dr.impPagado >= dr.impSaldoAnt - 0.01);
          if (dr.impSaldoInsoluto > 0 || isValidZero) {
            const insCents = Math.max(0, toCents(dr.impSaldoInsoluto));
            const prev = minInsolutoCents.get(targetUuid);
            minInsolutoCents.set(targetUuid, prev === undefined ? insCents : Math.min(prev, insCents));
          }
        }
      }
    } else if (c.uuidRelacionado) {
      const targetUuid = c.uuidRelacionado.trim().toUpperCase();
      const targetInv = usdByUuid.get(targetUuid);
      const cur = (c.moneda || 'MXN').toUpperCase();
      const invTc = targetInv && targetInv.tipoCambio > 1 ? targetInv.tipoCambio : 1;
      const usdCents =
        cur === 'USD' ? toCents(c.total) : cur === 'MXN' ? toCents(c.total / invTc) : 0;
      addSettled(targetUuid, usdCents);
    }
  }

  const result: UsdMonetaryItemInput[] = [];
  for (const doc of usdPpdDocs) {
    const key = (doc.uuid || '').trim().toUpperCase();
    const origCents = toCents(doc.total);
    const paidCents = key ? (settledUsdCents.get(key) ?? 0) : 0;
    let remainingCents = Math.max(0, origCents - paidCents);
    const minIns = key ? minInsolutoCents.get(key) : undefined;
    if (minIns !== undefined) remainingCents = Math.min(remainingCents, minIns);
    if (remainingCents <= 0) continue;
    result.push({ ...doc, saldoInsolutoUsd: fromCents(remainingCents) });
  }
  return result;
}

export function hasUnpaidPpdInvoicesByDirection(
  cfdis: readonly CfdiDocument[],
  ejercicio: number,
  periodo: number
): { hasUnpaidEmitidos: boolean; hasUnpaidRecibidos: boolean } {
  const targetPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  const settledCentsByUuid = new Map<string, number>();
  const settledZeroInsoluto = new Set<string>();

  for (const c of cfdis) {
    if (c.statusSat === 'CANCELADO') continue;
    if (c.tipoComprobante !== 'P' && c.tipoComprobante !== 'E') continue;
    const effDate = c.tipoComprobante === 'P' ? (c.fechaPago || c.fecha) : c.fecha;
    const cal = parseCalendarDate(effDate, ejercicio, targetPeriod);
    if (cal.year > ejercicio || (cal.year === ejercicio && cal.month > targetPeriod)) continue;

    if (c.relatedDocs && c.relatedDocs.length > 0) {
      for (const dr of c.relatedDocs) {
        const u = (dr.idDocumento || '').trim().toUpperCase();
        if (!u) continue;
        settledCentsByUuid.set(u, (settledCentsByUuid.get(u) ?? 0) + Math.max(0, toCents(dr.impPagado)));
        if (c.tipoComprobante === 'P' && dr.impSaldoInsoluto <= 0.01 && dr.impPagado > 0) {
          settledZeroInsoluto.add(u);
        }
      }
    } else if (c.uuidRelacionado) {
      for (const rawU of c.uuidRelacionado.split(/[\s,;]+/)) {
        const u = rawU.trim().toUpperCase();
        if (!u) continue;
        settledCentsByUuid.set(u, (settledCentsByUuid.get(u) ?? 0) + Math.max(0, toCents(c.total)));
      }
    }
  }

  let hasUnpaidEmitidos = false;
  let hasUnpaidRecibidos = false;
  for (const c of cfdis) {
    if (c.statusSat === 'CANCELADO' || c.tipoComprobante !== 'I' || c.metodoPago !== 'PPD') continue;
    const cal = parseCalendarDate(c.fecha, ejercicio, targetPeriod);
    if (cal.year > ejercicio || (cal.year === ejercicio && cal.month > targetPeriod)) continue;
    const u = (c.uuid || '').trim().toUpperCase();
    const isSettled = u
      ? settledZeroInsoluto.has(u) || (settledCentsByUuid.get(u) ?? 0) >= Math.max(0, toCents(c.total) - 1)
      : false;
    if (!isSettled) {
      if (c.direction === 'EMITIDO') hasUnpaidEmitidos = true;
      else if (c.direction === 'RECIBIDO') hasUnpaidRecibidos = true;
    }
  }
  return { hasUnpaidEmitidos, hasUnpaidRecibidos };
}
