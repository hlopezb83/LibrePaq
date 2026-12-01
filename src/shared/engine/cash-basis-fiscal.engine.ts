import type { CfdiDocument, Company, FiscalWorkpaperResponse, ThirdPartyRecord } from '../types';
import type { AccountingRuleRecord } from '../types/accounting-rules.types';
import { parseCalendarDate } from '../date-utils';
import {
  buildEfos69bWarning, buildResicoAlert, computeNominaDeductibleCents, deductIvaRetenidoFromBreakdownCents,
  extractBreakdownCents, getCfdiExchangeRate, resolveNonFixedAssetBaseCents,
  resolveRecibidoDeductiblePct, resolveRepBaseCents
} from './cash-basis-fiscal.helper';
import { checkCfdi69BBlock } from './efos-69b-block';
import { collectCancelledInvoiceUuids } from './cxc-cxp-cancelled-rep';
import { resolveDrPaidMxnForDiot } from './diot-pago-amounts';
import { addPaidToUuidMap, creditNoteCapFactor } from './diot-pago-inheritance';
import { fromCents, toCents } from './invariants-and-math';

export interface Efos69bWarning {
  uuid: string;
  rfc: string;
  severity: 'DEFINITIVO' | 'PRESUNTO';
  fecha: string;
  total: number;
  message: string;
}

export type Art5IvaClassification = 'GRAVADO' | 'EXENTO' | 'MIXTO';

type Art5TaggedRecord = {
  art5IvaClassification?: string | null;
  art5Clasificacion?: string | null;
  ivaDestinacion?: string | null;
  destinoIva?: string | null;
};

function readExplicitArt5Tag(rec?: Art5TaggedRecord | null): Art5IvaClassification | undefined {
  const raw = rec?.art5IvaClassification ?? rec?.art5Clasificacion ?? rec?.ivaDestinacion ?? rec?.destinoIva;
  const norm = raw ? String(raw).trim().toUpperCase() : '';
  return norm === 'GRAVADO' || norm === 'EXENTO' || norm === 'MIXTO' ? norm : undefined;
}

/** Clasifica un CFDI recibido conforme al Art. 5 fracc. V LIVA (GRAVADO, EXENTO o MIXTO). */
export function classifyReceivedCfdiArt5(
  doc: CfdiDocument,
  hasExemptActs: boolean,
  cfdiByUuid?: ReadonlyMap<string, CfdiDocument>,
  thirdParty?: ThirdPartyRecord
): Art5IvaClassification {
  const direct = readExplicitArt5Tag(doc as Art5TaggedRecord);
  if (direct) return direct;
  if (cfdiByUuid && (doc.tipoComprobante === 'P' || doc.tipoComprobante === 'E')) {
    for (const dr of doc.relatedDocs ?? []) {
      const inh = readExplicitArt5Tag(cfdiByUuid.get((dr.idDocumento || '').trim().toUpperCase()) as Art5TaggedRecord | undefined);
      if (inh) return inh;
    }
    for (const u of (doc.uuidRelacionado || '').split(/[\s,;]+/)) {
      const inh = readExplicitArt5Tag(cfdiByUuid.get(u.trim().toUpperCase()) as Art5TaggedRecord | undefined);
      if (inh) return inh;
    }
  }
  return readExplicitArt5Tag(thirdParty as Art5TaggedRecord | undefined) ?? (hasExemptActs ? 'MIXTO' : 'GRAVADO');
}

export interface Art5IvaBreakdown {
  ivaAcreditableIntacto: number;
  ivaAcreditableMixtoSinProrrateo: number;
  ivaAcreditableMixtoProrrateado: number;
  ivaExentoNoAcreditable: number;
}

export interface CashBasisFiscalParams {
  company: Company;
  ejercicio: number;
  periodo: number;
  cfdis: readonly CfdiDocument[];
  polizaIdsInPeriod?: ReadonlySet<string>;
  baseContableDevengada?: number;
  rules?: readonly AccountingRuleRecord[];
  thirdParties?: readonly ThirdPartyRecord[];
}

export interface CashBasisFiscalResult {
  isCashBasisRegime: boolean;
  hasCfdiCashActivity: boolean;
  hasEmitidosCashActivity: boolean;
  hasRecibidosCashActivity: boolean;
  hasPayrollCashActivity: boolean;
  hasUnpaidPpdInScope: boolean;
  ingresosPeriodo: number;
  ingresosAcumulados: number;
  deduccionesPeriodo: number;
  deduccionesAcumuladas: number;
  ivaTrasladadoCobradoPeriodo: number;
  ivaAcreditablePagadoPeriodo: number;
  ivaRetenidoFavorPeriodo: number;
  ivaRetenidoPorPagarPeriodo: number;
  isrRetenidoPorPagarPeriodo: number;
  isrRetenidoFavorAcumulado?: number;
  isrRetenidoFavorMesPeriodo?: number;
  cashBasisSummary: NonNullable<FiscalWorkpaperResponse['cashBasisSummary']>;
  resicoThresholdAlert: NonNullable<FiscalWorkpaperResponse['resicoThresholdAlert']>;
  ivaBreakdown: NonNullable<FiscalWorkpaperResponse['ivaBreakdown']>;
  art5IvaBreakdown: Art5IvaBreakdown;
  efos69bWarnings: Efos69bWarning[];
}

export function computeCashBasisFiscalSummary({
  company, ejercicio, periodo, cfdis, polizaIdsInPeriod, baseContableDevengada = 0, rules, thirdParties
}: CashBasisFiscalParams): CashBasisFiscalResult {
  const regimenClave = company.regimenFiscal.slice(0, 3);
  const isPersonaFisica = company.rfc.trim().length === 13;
  const esResico = regimenClave === '626';
  const esResicoPf = esResico && isPersonaFisica;
  const isCashBasisRegime = esResico || isPersonaFisica;
  const targetPeriod = periodo === 13 ? 12 : Math.max(1, Math.min(12, periodo));
  const thirdPartyByRfc = new Map<string, ThirdPartyRecord>();
  for (const tp of thirdParties ?? []) {
    if (tp.rfc) thirdPartyByRfc.set(tp.rfc.trim().toUpperCase(), tp);
  }

  let pueIngCents = 0, repIngCents = 0, ncIngCents = 0, ingAcumCents = 0;
  let dedPerCents = 0, dedAcumCents = 0, retResico125Cents = 0;
  let isrRetFavorAcumCents = 0, isrRetFavorMesCents = 0;
  let ivaRetFavorCents = 0, ivaRetPagarCents = 0, isrRetPagarCents = 0;
  let emB16 = 0, emI16 = 0, emB8 = 0, emI8 = 0, emB0 = 0, emBEx = 0, emBNoObj = 0;
  let recI16 = 0, recI8 = 0, recIeps = 0;
  let recGravadoIvaCents = 0, recExentoIvaCents = 0, recMixtoOrDefaultIvaCents = 0;
  let hasEmitidosCashActivity = false, hasRecibidosCashActivity = false;
  let hasPayrollCashActivity = false, hasUnpaidPpdInScope = false;
  const efos69bWarnings: Efos69bWarning[] = [];

  const cfdiByUuid = new Map<string, CfdiDocument>();
  const ppdInvoiceUuids = new Set<string>();
  const paidMxnByUuid = new Map<string, number>();
  const cancelledInvoiceUuids = collectCancelledInvoiceUuids(cfdis, company.id);

  for (const c of cfdis) {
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

  for (const doc of cfdis) {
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
    const inPoliza = Boolean(polizaIdsInPeriod && doc.polizaId && polizaIdsInPeriod.has(doc.polizaId));
    if (!inPoliza && (cal.year !== ejercicio || cal.month > targetPeriod)) continue;
    const inPeriod = polizaIdsInPeriod && doc.polizaId ? inPoliza : cal.month === targetPeriod;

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
        recI16 += sign * scaledI16;
        recI8 += sign * scaledI8;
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

  const ingresosPeriodoCents = Math.max(0, pueIngCents + repIngCents - ncIngCents);
  const ingresosAcumMxn = fromCents(Math.max(0, ingAcumCents));
  const resicoThresholdAlert = buildResicoAlert(esResico, isPersonaFisica, ingresosAcumMxn);

  const gravadosCents = Math.max(0, emB16 + emB8 + emB0);
  const exentosCents = Math.max(0, emBEx);
  const noObjetoCents = Math.max(0, emBNoObj);
  const totalActosCents = gravadosCents + exentosCents + noObjetoCents;
  const prorationFactor = exentosCents > 0 || noObjetoCents > 0
    ? (totalActosCents > 0 ? Math.floor((gravadosCents / totalActosCents + 1e-12) * 10000) / 10000 : 0)
    : 1;
  const hasExemptActs = exentosCents > 0 || noObjetoCents > 0;
  const ivaIntactoCents = Math.max(0, recGravadoIvaCents + (hasExemptActs ? 0 : recMixtoOrDefaultIvaCents));
  const ivaMixtoSinCents = Math.max(0, hasExemptActs ? recMixtoOrDefaultIvaCents : 0);
  const ivaMixtoProrrateadoCents = Math.round(ivaMixtoSinCents * prorationFactor);
  const ivaExentoNoAcreditableCents = Math.max(0, recExentoIvaCents);
  const ivaSinCents = ivaIntactoCents + ivaMixtoSinCents;
  const ivaProrrateadoCents = ivaIntactoCents + ivaMixtoProrrateadoCents;

  return {
    isCashBasisRegime,
    hasCfdiCashActivity: hasEmitidosCashActivity || hasRecibidosCashActivity || hasPayrollCashActivity,
    hasEmitidosCashActivity,
    hasRecibidosCashActivity,
    hasPayrollCashActivity,
    hasUnpaidPpdInScope,
    ingresosPeriodo: fromCents(ingresosPeriodoCents),
    ingresosAcumulados: ingresosAcumMxn,
    deduccionesPeriodo: fromCents(Math.max(0, dedPerCents)),
    deduccionesAcumuladas: fromCents(Math.max(0, dedAcumCents)),
    ivaTrasladadoCobradoPeriodo: fromCents(Math.max(0, emI16 + emI8)),
    ivaAcreditablePagadoPeriodo: fromCents(ivaProrrateadoCents),
    ivaRetenidoFavorPeriodo: fromCents(Math.max(0, ivaRetFavorCents)),
    ivaRetenidoPorPagarPeriodo: fromCents(Math.max(0, ivaRetPagarCents)),
    isrRetenidoPorPagarPeriodo: fromCents(Math.max(0, isrRetPagarCents)),
    isrRetenidoFavorAcumulado: fromCents(Math.max(0, isrRetFavorAcumCents)),
    isrRetenidoFavorMesPeriodo: fromCents(Math.max(0, isrRetFavorMesCents)),
    cashBasisSummary: {
      isCashBasisRegime,
      baseContableDevengada,
      ingresosCobradosFlujo: fromCents(ingresosPeriodoCents),
      deduccionesPagadasFlujo: fromCents(Math.max(0, dedPerCents)),
      retencionResico125: fromCents(Math.max(0, retResico125Cents)),
      pueIngresos: fromCents(pueIngCents),
      repIngresos: fromCents(repIngCents),
      creditNotesRestados: fromCents(ncIngCents),
      ...(!esResicoPf ? { isrRetenidoFavorAcumulado: fromCents(Math.max(0, isrRetFavorAcumCents)) } : {})
    },
    resicoThresholdAlert,
    ivaBreakdown: {
      base16: fromCents(Math.max(0, emB16)),
      base8: fromCents(Math.max(0, emB8)),
      base0: fromCents(Math.max(0, emB0)),
      baseExento: fromCents(exentosCents),
      ...(noObjetoCents > 0 ? { baseNoObjeto: fromCents(noObjetoCents) } : {}),
      iepsAcreditable: fromCents(Math.max(0, recIeps)),
      prorationFactor,
      ivaAcreditableSinProrrateo: fromCents(ivaSinCents),
      ivaAcreditableProrrateado: fromCents(ivaProrrateadoCents)
    },
    art5IvaBreakdown: {
      ivaAcreditableIntacto: fromCents(ivaIntactoCents), ivaAcreditableMixtoSinProrrateo: fromCents(ivaMixtoSinCents),
      ivaAcreditableMixtoProrrateado: fromCents(ivaMixtoProrrateadoCents), ivaExentoNoAcreditable: fromCents(ivaExentoNoAcreditableCents)
    },
    efos69bWarnings
  };
}
