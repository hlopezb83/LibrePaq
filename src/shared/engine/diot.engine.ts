import type {
  AccountWithBalance,
  CfdiDocument,
  Company,
  DiotReportResponse,
  DiotSupplierRow,
  Poliza,
  ThirdPartyRecord
} from '../types';
import { parseCalendarDate } from '../date-utils';
import { computeCashBasisFiscalSummary } from './cash-basis-fiscal.engine';
import { buildNonCreditableDelta, DIOT_NON_CREDITABLE_KEYS } from './diot-non-creditable.helper';
import { checkCfdi69BBlock } from './efos-69b-block';
import { reconstructGrossIvaAfterProvision } from './fiscal-trial-balance.helper';
import { fromCents, sumCents, toCents } from './invariants-and-math';
import {
  buildDiot54BatchLine,
  DIOT_GLOBAL_RFC,
  generateDiotTxt,
  normalizeDiotTipoOperacion,
  resolveDiotDocAmounts,
  resolveDrPaidMxnForDiot,
  validateDiotBatchLines,
  type DiotBatchValidationWarning,
  type DiotTipoOperacion,
  type DiotTipoTercero,
  type DiotTxtRowInput
} from './diot-txt';
import {
  addPaidToUuidMap,
  buildRecibidoByUuid,
  creditNoteCapFactor,
  resolveInheritedPago
} from './diot-pago-inheritance';

export {
  buildDiot54BatchLine,
  generateDiotTxt,
  validateDiotBatchLines,
  type DiotBatchValidationWarning,
  type DiotTipoOperacion,
  type DiotTipoTercero,
  type DiotTxtRowInput
};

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

const ACCUM_KEYS = [
  'actosPagados16', 'actosPagados8', 'actosPagados0', 'actosExentos', 'iepsPagado',
  'ivaAcreditable16Only', 'ivaAcreditable8', 'ivaAcreditableImportacionesTangibles',
  'ivaAcreditableImportacionesIntangibles', 'ivaRetenido', 'isrRetenido', 'totalPagado',
  'devolucionesMxn', 'devoluciones8', 'devolucionesImportacionesTangibles',
  'devolucionesImportacionesIntangibles', 'importacionesTangibles16', 'importacionesIntangibles16',
  'importacionesExentas', 'actosNoObjeto', 'actosNoObjetoExtranjero',
  ...DIOT_NON_CREDITABLE_KEYS,
  'ivaAcreditable16Proporcional', 'ivaAcreditable8Proporcional',
  'ivaAcreditableImportacionesTangiblesProporcional', 'ivaAcreditableImportacionesIntangiblesProporcional'
] as const;

type AccumKey = (typeof ACCUM_KEYS)[number];
type InternalDiotRow = Omit<DiotSupplierRow, 'tipoOperacion'> &
  Record<AccumKey, number> & {
    tipoOperacion: DiotTipoOperacion;
    pais?: string;
    nacionalidad?: string;
    jurisdiccionFiscal?: string;
    idFiscal?: string;
    regionFronteriza: 'NORTE' | 'SUR';
  };

type ExtendedThirdParty = ThirdPartyRecord & {
  pais?: string | null;
  nacionalidad?: string | null;
  jurisdiccionFiscal?: string | null;
  idFiscal?: string | null;
};

const normVendor = (s: string) =>
  s.trim().toUpperCase().replace(/[^A-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

const foreignNamesMatch = (a: string, b: string): boolean => {
  const na = normVendor(a), nb = normVendor(b);
  return Boolean(na && nb && (na === nb || (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na)))));
};

function computeReconstructedIvaTrasladado(trialBalance: readonly AccountWithBalance[], periodPolizas?: readonly Poliza[]): number {
  const ivaCobradoAccs = trialBalance.filter(
    (a) => a.isAffectable !== false && (a.satGroupCode === '208.01' || a.satGroupCode?.startsWith('208.01') || a.code.startsWith('208-01'))
  );
  const ivaPagadoAccs = trialBalance.filter(
    (a) => a.isAffectable !== false && (a.satGroupCode === '118.01' || a.satGroupCode === '118.02' || a.code.startsWith('118-01') || a.code.startsWith('118-02'))
  );
  const { tbIvaCobrado } = reconstructGrossIvaAfterProvision(trialBalance, ivaCobradoAccs, ivaPagadoAccs, periodPolizas);
  if (tbIvaCobrado > 0) return tbIvaCobrado;
  const netCobradoCents = sumCents(ivaCobradoAccs.map((a) => a.periodCredits - a.periodCharges));
  const sum208ChargesCents = sumCents(ivaCobradoAccs.map((a) => a.periodCharges));
  const hasProvisionCred = trialBalance.some((a) => {
    if (a.isAffectable === false) return false;
    const is213 = a.code === '213-01-001' || a.satGroupCode === '213.01';
    const is113 = a.code === '113-01-001' || a.satGroupCode === '113.01';
    return (is213 && toCents(a.periodCredits) > 0) || (is113 && toCents(a.periodCharges) > 0);
  });
  return netCobradoCents === 0 && sum208ChargesCents > 0 && hasProvisionCred ? fromCents(sum208ChargesCents) : 0;
}

/**
 * Motor único de cálculo y generación de layout DIOT (Formato SAT 2025/2026 de 54 campos)
 * compartido entre SQLite local y Supabase Cloud.
 */
export interface DiotExtendedTotals {
  actosPagados16: number;
  actosPagados16Only: number;
  actosPagados8: number;
  actosPagados0: number;
  actosExentos: number;
  importacionesTangibles16: number;
  importacionesIntangibles16: number;
  ivaAcreditable16: number;
  ivaAcreditable8: number;
  ivaRetenido: number;
  isrRetenido: number;
  ivaTrasladadoCobrado: number;
  ivaNetoCargoFavor: number;
}

export function computeDiotReportData({
  company, ejercicio, periodo, cfdis, polizaIdsInPeriod, trialBalance, thirdParties, periodPolizas, prorationFactor: explicitProration
}: DiotComputationParams): DiotReportResponse & { totals: DiotExtendedTotals; validationWarnings: DiotBatchValidationWarning[] } {
  const targetPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  const ppdInvoiceUuids = new Set<string>();
  const paidDocUuidsAllUpToPeriod = new Set<string>();
  const paidMxnByUuid = new Map<string, number>();
  const cfdiByUuid = buildRecibidoByUuid(cfdis);

  for (const c of cfdis) {
    if (c.direction !== 'RECIBIDO' || c.statusSat === 'CANCELADO') continue;
    const upperUuid = (c.uuid || '').trim().toUpperCase();
    if (c.metodoPago === 'PPD' && c.tipoComprobante !== 'E' && upperUuid) ppdInvoiceUuids.add(upperUuid);
    const effDate = c.tipoComprobante === 'P' ? (c.fechaPago || c.fecha) : c.fecha;
    const cal = parseCalendarDate(effDate, ejercicio, targetPeriod);
    const isPaidUp = (c.polizaId && polizaIdsInPeriod.has(c.polizaId)) || (Boolean(c.polizaId) && (cal.year < ejercicio || (cal.year === ejercicio && cal.month <= targetPeriod)));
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

  const paidRecibidos = cfdis.filter((c) => {
    if (c.direction !== 'RECIBIDO' || c.statusSat === 'CANCELADO' || c.tipoComprobante === 'T' || c.tipoComprobante === 'N') return false;
    if (!c.polizaId || !polizaIdsInPeriod.has(c.polizaId)) return false;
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

  const thirdPartyByRfc = new Map<string, ExtendedThirdParty>();
  const foreignThirdParties: ExtendedThirdParty[] = [];
  for (const tp of thirdParties ?? []) {
    if (!tp.rfc) continue;
    const upper = tp.rfc.trim().toUpperCase();
    const ext = tp as ExtendedThirdParty;
    if (upper === 'XEXX010101000' || upper.startsWith('XEXX') || tp.tipoTerceroDiot === '05') foreignThirdParties.push(ext);
    if (!thirdPartyByRfc.has(upper)) thirdPartyByRfc.set(upper, ext);
  }

  let unpostedPaidCfdisCount = 0;
  for (const c of cfdis) {
    if (c.direction !== 'RECIBIDO' || c.statusSat === 'CANCELADO' || c.tipoComprobante === 'T' || c.tipoComprobante === 'N') continue;
    if (c.metodoPago !== 'PUE' && c.tipoComprobante !== 'P') continue;
    if (c.tipoComprobante !== 'P' && toCents(c.total) <= 0) continue;
    const cal = parseCalendarDate(c.tipoComprobante === 'P' ? (c.fechaPago || c.fecha) : c.fecha, ejercicio, targetPeriod);
    if (cal.year === ejercicio && cal.month === targetPeriod && (!c.polizaId || !polizaIdsInPeriod.has(c.polizaId))) unpostedPaidCfdisCount += 1;
  }

  const prorationFactor =
    explicitProration ??
    computeCashBasisFiscalSummary({ company, ejercicio, periodo, cfdis, polizaIdsInPeriod, thirdParties }).ivaBreakdown.prorationFactor;

  const byRfcOp = new Map<string, InternalDiotRow>();
  const efosWarnings: DiotBatchValidationWarning[] = [];

  for (const doc of paidRecibidos) {
    const rfc = doc.emisorRfc.trim().toUpperCase();
    const upperUuid = (doc.uuid || '').trim().toUpperCase();
    const docNameUpper = doc.emisorNombre.trim().toUpperCase();
    const isGastoSinCfdi = upperUuid.startsWith('NOCFDI-') || rfc === 'XAXX010101000';
    const isGenericForeignRfc = !isGastoSinCfdi && (rfc === 'XEXX010101000' || rfc.startsWith('XEXX'));
    const isRealForeignNoCfdi = Boolean(doc.isForeignNoCfdi) && !isGastoSinCfdi;
    const matchedForeignTp = isGenericForeignRfc
      ? foreignThirdParties.find((tp) => tp.rfc.trim().toUpperCase() === rfc && normVendor(tp.nombre) === normVendor(doc.emisorNombre)) ??
        (foreignThirdParties.length === 1 && foreignNamesMatch(foreignThirdParties[0]!.nombre, doc.emisorNombre) ? foreignThirdParties[0] : undefined)
      : undefined;
    const thirdParty = isGenericForeignRfc ? matchedForeignTp : thirdPartyByRfc.get(rfc);
    const efos = checkCfdi69BBlock(doc, thirdParty?.estatus69B);
    if (efos.severity === 'DEFINITIVO' || efos.severity === 'PRESUNTO') {
      const msg = efos.severity === 'DEFINITIVO'
        ? `CFDI ${doc.uuid || doc.id} pagado pertenece a proveedor EFOS DEFINITIVO (Art. 69-B CFF): ${efos.rfc || rfc}. Requiere materialidad.`
        : `CFDI ${doc.uuid || doc.id} pagado pertenece a proveedor EFOS PRESUNTO (Art. 69-B CFF): ${efos.rfc || rfc}. En desvirtuación.`;
      efosWarnings.push({ rfc: efos.rfc || rfc, nombre: doc.emisorNombre, message: msg });
    }
    const tipoTercero: DiotTipoTercero = isGastoSinCfdi
      ? (thirdParty?.tipoTerceroDiot && thirdParty.tipoTerceroDiot !== '05' ? thirdParty.tipoTerceroDiot : '04')
      : (thirdParty?.tipoTerceroDiot ?? (isRealForeignNoCfdi || isGenericForeignRfc ? '05' : '04'));
    const concLower = doc.conceptoPrincipal.toLowerCase();
    const inferredOp = thirdParty?.tipoOperacionDiot ??
      (concLower.includes('pedimento') || concLower.includes('aduana') ? '07'
        : concLower.includes('renta') || concLower.includes('arrendamiento') ? '06'
        : concLower.includes('honorario') || concLower.includes('auditor') || concLower.includes('consultor') ? '03' : '85');
    const tipoOperacion = normalizeDiotTipoOperacion(inferredOp, tipoTercero);
    const isForeign = !isGastoSinCfdi && (tipoTercero === '05' || isGenericForeignRfc || isRealForeignNoCfdi);
    const amt = resolveDiotDocAmounts(doc, thirdParty, {
      prorationFactor, tipoOperacion, isForeign, inherited: resolveInheritedPago(doc, cfdiByUuid), cfdiByUuid
    });
    const sign = amt.isCreditNote ? -1 : 1;
    // P0-10: una NC (Tipo E) de una factura PPD no puede exceder lo efectivamente pagado de esa factura.
    const capScale = amt.isCreditNote ? creditNoteCapFactor(doc, ppdInvoiceUuids, paidMxnByUuid, amt.totalMxn) : 1;
    const groupKey = tipoTercero === '15'
      ? `${DIOT_GLOBAL_RFC}::${tipoOperacion}`
      : isForeign ? `${rfc}::${thirdParty?.idFiscal?.trim() || docNameUpper}::${tipoOperacion}` : `${rfc}::${tipoOperacion}`;

    const rawDelta: Record<AccumKey, number> = {
      actosPagados16: amt.subtotal16, actosPagados8: amt.subtotal8,
      actosPagados0: sign * amt.baseCero, actosExentos: sign * amt.baseExenta, iepsPagado: amt.iepsPagado,
      ivaAcreditable16Only: fromCents(toCents(sign * amt.iva16Mxn)), ivaAcreditable8: fromCents(toCents(sign * amt.iva8Mxn)),
      ivaAcreditableImportacionesTangibles: fromCents(toCents(sign * amt.ivaImportacionesTangiblesMxn)),
      ivaAcreditableImportacionesIntangibles: fromCents(toCents(sign * amt.ivaImportacionesIntangiblesMxn)),
      ivaAcreditable16Proporcional: fromCents(toCents(sign * amt.iva16Proporcional)), ivaAcreditable8Proporcional: fromCents(toCents(sign * amt.iva8Proporcional)),
      ivaAcreditableImportacionesTangiblesProporcional: fromCents(toCents(sign * amt.ivaImportacionesTangiblesProporcional)),
      ivaAcreditableImportacionesIntangiblesProporcional: fromCents(toCents(sign * amt.ivaImportacionesIntangiblesProporcional)),
      ivaRetenido: sign * amt.ivaRetenidoMxn, isrRetenido: sign * amt.isrRetenidoMxn, totalPagado: sign * amt.totalMxn,
      devolucionesMxn: amt.devolucion16, devoluciones8: amt.devolucion8,
      devolucionesImportacionesTangibles: amt.devolucionImportacionesTangibles,
      devolucionesImportacionesIntangibles: amt.devolucionImportacionesIntangibles,
      importacionesTangibles16: amt.importacionesTangibles16, importacionesIntangibles16: amt.importacionesIntangibles16,
      importacionesExentas: amt.importacionesExentas, actosNoObjeto: sign * amt.actosNoObjeto, actosNoObjetoExtranjero: sign * amt.actosNoObjetoExtranjero,
      ...buildNonCreditableDelta(amt, sign)
    };
    const delta = capScale < 1
      ? (Object.fromEntries(ACCUM_KEYS.map((k) => [k, rawDelta[k] * capScale])) as Record<AccumKey, number>)
      : rawDelta;

    const sumRowIvaAcred = (r: Record<AccumKey, number>) =>
      fromCents(toCents(r.ivaAcreditable16Only) + toCents(r.ivaAcreditable8) + toCents(r.ivaAcreditableImportacionesTangibles) + toCents(r.ivaAcreditableImportacionesIntangibles));

    const existing = byRfcOp.get(groupKey);
    if (!existing) {
      const initAcc = Object.fromEntries(ACCUM_KEYS.map((k) => [k, fromCents(toCents(delta[k]))])) as Record<AccumKey, number>;
      byRfcOp.set(groupKey, {
        rfc: tipoTercero === '15' ? DIOT_GLOBAL_RFC : rfc, nombre: doc.emisorNombre, tipoTercero, tipoOperacion,
        ...initAcc, ivaAcreditable16: sumRowIvaAcred(initAcc), cfdiCount: 1, batchLine: '',
        pais: thirdParty?.pais ?? undefined, nacionalidad: thirdParty?.nacionalidad ?? undefined,
        jurisdiccionFiscal: thirdParty?.jurisdiccionFiscal ?? undefined, idFiscal: thirdParty?.idFiscal ?? undefined,
        regionFronteriza: thirdParty?.regionFronteriza === 'SUR' ? 'SUR' : 'NORTE'
      });
    } else {
      for (const k of ACCUM_KEYS) existing[k] = fromCents(toCents(existing[k]) + toCents(delta[k]));
      existing.ivaAcreditable16 = sumRowIvaAcred(existing);
      existing.cfdiCount += 1;
    }
  }

  const internalRows = Array.from(byRfcOp.values());
  const rows: DiotSupplierRow[] = internalRows.map((r) => ({
    rfc: r.rfc, nombre: r.nombre, tipoTercero: r.tipoTercero, tipoOperacion: r.tipoOperacion as DiotSupplierRow['tipoOperacion'],
    actosPagados16: r.actosPagados16, actosPagados8: r.actosPagados8, actosPagados0: Math.max(0, r.actosPagados0),
    actosExentos: Math.max(0, r.actosExentos), iepsPagado: r.iepsPagado, ivaAcreditable16: r.ivaAcreditable16,
    ivaRetenido: r.ivaRetenido, isrRetenido: r.isrRetenido, totalPagado: r.totalPagado, cfdiCount: r.cfdiCount,
    ...(r.importacionesTangibles16 ? { importacionesTangibles16: r.importacionesTangibles16 } : {}),
    ...(r.importacionesIntangibles16 ? { importacionesIntangibles16: r.importacionesIntangibles16 } : {}),
    batchLine: buildDiot54BatchLine({
      ...r,
      actosPagados0: Math.max(0, r.actosPagados0),
      actosExentos: Math.max(0, r.actosExentos),
      actosNoObjeto: Math.max(0, r.actosNoObjeto),
      actosNoObjetoExtranjero: Math.max(0, r.actosNoObjetoExtranjero),
      ivaAcreditable16: r.ivaAcreditable16Only
    })
  } as DiotSupplierRow));

  const actosPagados16Only = fromCents(sumCents(internalRows.map((r) => r.actosPagados16)));
  const actosPagados8Total = fromCents(sumCents(internalRows.map((r) => r.actosPagados8 || 0)));
  const actosPagados0Total = fromCents(sumCents(rows.map((r) => r.actosPagados0 || 0)));
  const actosExentosTotal = fromCents(sumCents(rows.map((r) => r.actosExentos || 0)));
  const importacionesTangibles16Total = fromCents(sumCents(internalRows.map((r) => r.importacionesTangibles16)));
  const importacionesIntangibles16Total = fromCents(sumCents(internalRows.map((r) => r.importacionesIntangibles16)));
  const ivaAcreditable8Total = fromCents(sumCents(internalRows.map((r) => r.ivaAcreditable8 || 0)));
  const actosPagados16 = fromCents(
    toCents(actosPagados16Only) + toCents(actosPagados8Total) + toCents(importacionesTangibles16Total) + toCents(importacionesIntangibles16Total)
  );
  const ivaAcreditable16 = fromCents(sumCents(rows.map((r) => r.ivaAcreditable16)));
  const ivaRetenido = fromCents(sumCents(rows.map((r) => r.ivaRetenido)));
  const isrRetenido = fromCents(sumCents(rows.map((r) => r.isrRetenido)));
  const ivaTrasladadoCobrado = computeReconstructedIvaTrasladado(trialBalance, periodPolizas);
  const ivaNetoCargoFavor = fromCents(toCents(ivaTrasladadoCobrado) - toCents(ivaAcreditable16));
  const mesStr = String(periodo).padStart(2, '0');

  return {
    company, ejercicio, periodo, rows,
    totals: {
      actosPagados16, actosPagados16Only, actosPagados8: actosPagados8Total,
      actosPagados0: actosPagados0Total, actosExentos: actosExentosTotal,
      importacionesTangibles16: importacionesTangibles16Total,
      importacionesIntangibles16: importacionesIntangibles16Total,
      ivaAcreditable16, ivaAcreditable8: ivaAcreditable8Total,
      ivaRetenido, isrRetenido, ivaTrasladadoCobrado, ivaNetoCargoFavor
    },
    batchTxtContent: rows.map((r) => r.batchLine).join('\n'),
    filename: `DIOT_${company.rfc}_${ejercicio}_${mesStr}.txt`,
    unpostedPaidCfdisCount,
    validationWarnings: [...efosWarnings, ...validateDiotBatchLines(rows)]
  };
}
