import type { DiotSupplierRow, ThirdPartyRecord } from '../types';
import { parseCalendarDate } from '../date-utils';
import { computeCashBasisFiscalSummary } from './cash-basis-fiscal.engine';
import { buildNonCreditableDelta, DIOT_NON_CREDITABLE_KEYS } from './diot-non-creditable.helper';
import { checkCfdi69BBlock } from './efos-69b-block';
import { fromCents, toCents } from './invariants-and-math';
import { DIOT_GLOBAL_RFC, normalizeDiotTipoOperacion, resolveDiotDocAmounts, type DiotBatchValidationWarning, type DiotTipoOperacion, type DiotTipoTercero } from './diot-txt';
import { creditNoteCapFactor, resolveInheritedPago } from './diot-pago-inheritance';
import { type DiotComputationParams, indexPaidDocuments } from './diot-period';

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

export function groupDiotSuppliers(params: DiotComputationParams, paid: ReturnType<typeof indexPaidDocuments>) {
  const { company, ejercicio, periodo, cfdis, polizaIdsInPeriod, thirdParties, prorationFactor: explicitProration } = params;
  const { targetPeriod, ppdInvoiceUuids, paidMxnByUuid, cfdiByUuid, paidRecibidos } = paid;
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
  return { unpostedPaidCfdisCount, byRfcOp, efosWarnings };
}
