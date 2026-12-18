import { toCents } from './invariants-and-math';
import { splitRepPeriods } from './rep-periods';
import type { AccountWithBalance, CfdiDocument, Company, Poliza, ThirdPartyRecord } from '../types';
import { parseCalendarDate } from '../date-utils';
import { resolveDrPaidMxnForDiot } from './diot-txt';
import { addPaidToUuidMap, buildRecibidoByUuid } from './diot-pago-inheritance';

export interface DiotComputationParams {
  company: Company;
  ejercicio: number;
  periodo: number;
  cfdis: readonly CfdiDocument[];
  polizaIdsInPeriod: ReadonlySet<string>;
  trialBalance: readonly AccountWithBalance[];
  thirdParties?: readonly ThirdPartyRecord[];
  periodPolizas?: readonly Poliza[];
  prorationFactor?: number;
}

export function indexPaidDocuments(params: DiotComputationParams) {
  const { ejercicio, periodo, cfdis, polizaIdsInPeriod } = params;
  const targetPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  const ppdInvoiceUuids = new Set<string>();
  const paidDocUuidsAllUpToPeriod = new Set<string>();
  const paidMxnByUuid = new Map<string, number>();
  const cfdiByUuid = buildRecibidoByUuid(cfdis);

  let unpostedPaidCfdisCount = 0;
  const { documents, dated } = splitRepPeriods(cfdis);
  for (const c of documents) {
    if (c.direction !== 'RECIBIDO' || c.statusSat === 'CANCELADO') continue;
    const upperUuid = (c.uuid || '').trim().toUpperCase();
    if (c.metodoPago === 'PPD' && c.tipoComprobante !== 'E' && upperUuid) ppdInvoiceUuids.add(upperUuid);
    const effDate = c.tipoComprobante === 'P' ? (c.fechaPago || c.fecha) : c.fecha;
    const cal = parseCalendarDate(effDate, ejercicio, targetPeriod);
    const current = cal.year === ejercicio && cal.month === targetPeriod;
    const posted = Boolean(c.polizaId && polizaIdsInPeriod.has(c.polizaId));
    const cashDocument = c.tipoComprobante === 'P' || (c.metodoPago === 'PUE' &&
      c.tipoComprobante !== 'T' && c.tipoComprobante !== 'N' && toCents(c.total) > 0);
    if (current && cashDocument && !(dated.has(c) ? c.polizaId : posted)) unpostedPaidCfdisCount++;
    const isPaidUp = (!dated.has(c) && posted) || (c.polizaId &&
      (cal.year < ejercicio || (cal.year === ejercicio && cal.month <= targetPeriod)));
    if (!isPaidUp) continue;
    if (c.tipoComprobante === 'P') {
      const fallbackTc = c.moneda && c.moneda !== 'MXN' && (c.tipoCambio || 1) > 0 ? c.tipoCambio || 1 : 1;
      const relDocs = (c.relatedDocs ?? []).filter((dr) => Boolean(dr.idDocumento?.trim()));
      const uuids = (c.uuidRelacionado || '').split(/[\s,;]+/).map((u) => u.trim().toUpperCase()).filter(Boolean);
      for (const u of uuids) paidDocUuidsAllUpToPeriod.add(u);
      if (relDocs.length > 0) {
        for (const dr of relDocs) {
          const drUuid = dr.idDocumento.trim().toUpperCase();
          paidDocUuidsAllUpToPeriod.add(drUuid);
          addPaidToUuidMap(paidMxnByUuid, drUuid, resolveDrPaidMxnForDiot(dr, c, fallbackTc));
        }
      } else if (uuids.length > 0) {
        const perUuidMxn = Math.max(0, (c.total > 0 ? c.total : c.subtotal) * fallbackTc) / uuids.length;
        for (const u of uuids) addPaidToUuidMap(paidMxnByUuid, u, perUuidMxn);
      }
    } else if (c.metodoPago === 'PUE' && c.tipoComprobante !== 'E' && upperUuid) {
      paidDocUuidsAllUpToPeriod.add(upperUuid);
    }
  }

  const paidRecibidos = documents.filter((c) => {
    if (c.direction !== 'RECIBIDO' || c.statusSat === 'CANCELADO' || c.tipoComprobante === 'T' || c.tipoComprobante === 'N') return false;
    if (!c.polizaId) return false;
    if (dated.has(c)) {
      const cal = parseCalendarDate(c.fechaPago);
      return cal.year === ejercicio && cal.month === targetPeriod;
    }
    if (!polizaIdsInPeriod.has(c.polizaId)) return false;
    if (c.tipoComprobante === 'E') {
      if (c.metodoPago === 'PPD') return false;
      const relList = [
        ...(c.uuidRelacionado || '').split(/[\s,;]+/).map((u) => u.trim().toUpperCase()).filter(Boolean),
        ...(c.relatedDocs ?? []).map((dr) => (dr.idDocumento || '').trim().toUpperCase()).filter(Boolean)
      ];
      return !relList.some((u) => ppdInvoiceUuids.has(u) && !paidDocUuidsAllUpToPeriod.has(u));
    }
    return c.metodoPago === 'PUE' || c.tipoComprobante === 'P';
  });
  return { targetPeriod, unpostedPaidCfdisCount, ppdInvoiceUuids, paidMxnByUuid, cfdiByUuid, paidRecibidos };
}
