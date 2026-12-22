import { readBreakdown, readRelated } from './cfdi-json';
import { pendingForJournal } from '../workspace-count';
import { cfdiCalendarDay, parseCalendarDate } from '../date-utils';
import { resolveCfdiPaymentDate } from '../xml-utils';
import type { CfdiDocument, CfdiRelatedDoc } from '../types';
import {
  extractBreakdownCents,
  getCfdiExchangeRate,
  resolveRepBaseCents
} from './cash-basis-fiscal.helper';
import { resolveDrPaidMxnForDiot } from './diot-pago-amounts';
import { toCents } from './invariants-and-math';

interface RelatedDocWithTraslados extends CfdiRelatedDoc {
  traslados?: Array<{ impuesto?: string; base?: number; importe?: number }>;
}

export function parseValidMonitorCalendarDate(raw: string): { year: number; month: number } | null {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/.exec(trimmed);
  if (!match) return null;
  const rawY = Number.parseInt(match[1] ?? '', 10);
  const rawM = Number.parseInt(match[2] ?? '', 10);
  if (rawY < 1990 || rawY > 2100 || rawM < 1 || rawM > 12) return null;
  const cal = parseCalendarDate(trimmed, rawY, rawM);
  return { year: cal.year, month: cal.month };
}

function buildSyntheticCfdiForMonitor(row: Record<string, unknown>): CfdiDocument {
  const relatedDocs = readRelated(row.related_docs, row);
  const taxBreakdown = readBreakdown(row.tax_breakdown);
  return {
    id: String(row.id ?? ''),
    companyId: String(row.company_id ?? ''),
    uuid: '',
    fecha: cfdiCalendarDay(String(row.fecha ?? '')),
    fechaPago: resolveCfdiPaymentDate(row),
    tipoComprobante: (row.tipo_comprobante as CfdiDocument['tipoComprobante']) || 'I',
    direction: (row.direction as CfdiDocument['direction']) || 'EMITIDO',
    serie: '',
    folio: '',
    emisorRfc: '',
    emisorNombre: '',
    receptorRfc: '',
    receptorNombre: '',
    conceptoPrincipal: String(row.concepto_principal ?? ''),
    claveProdServ: '01010101',
    moneda: String(row.moneda ?? 'MXN'),
    tipoCambio: Number(row.tipo_cambio || 1),
    subtotal: Number(row.subtotal || 0),
    descuento: Number(row.descuento || 0),
    ivaTrasladado: Number(row.iva_trasladado || 0),
    isrRetenido: Number(row.isr_retenido || 0),
    ivaRetenido: Number(row.iva_retenido || 0),
    total: Number(row.total || 0),
    metodoPago: (row.metodo_pago as CfdiDocument['metodoPago']) || 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    statusSat: (row.status_sat as CfdiDocument['statusSat']) || 'VIGENTE',
    polizaId: row.poliza_id ? String(row.poliza_id) : null,
    xmlRaw: '',
    relatedDocs,
    taxBreakdown
  };
}

function resolveRepAmountsCents(doc: CfdiDocument, tc: number): { baseCents: number; ivaCents: number; paidCents: number } {
  const related: readonly RelatedDocWithTraslados[] = doc.relatedDocs ?? [];
  const paidCents = related.reduce((sum, dr) => sum + toCents(resolveDrPaidMxnForDiot(dr, doc, tc)), 0);

  if (!doc.taxBreakdown && doc.ivaTrasladado <= 0 && related.some((dr) => Array.isArray(dr.traslados) && dr.traslados.length > 0)) {
    let baseCents = 0;
    let ivaCents = 0;
    for (const dr of related) {
      const drPaidMxn = resolveDrPaidMxnForDiot(dr, doc, tc);
      const scale = dr.impPagado > 0 ? drPaidMxn / dr.impPagado : 1;
      for (const t of dr.traslados ?? []) {
        if (t.impuesto && t.impuesto !== '002') continue;
        baseCents += toCents(Number(t.base || 0) * scale);
        ivaCents += toCents(Number(t.importe || 0) * scale);
      }
    }
    if (baseCents > 0 || ivaCents > 0) {
      return { baseCents, ivaCents, paidCents };
    }
  }

  const baseCents = resolveRepBaseCents(doc, tc);
  const bd = extractBreakdownCents(doc, baseCents, tc);
  return { baseCents, ivaCents: bd.i16 + bd.i8, paidCents };
}

export interface MonitorCfdiAccumulated {
  pendingCfdisCount: number;
  monthCfdisCount: number;
  efosAlertsCount: number;
  ivaTrasCents: number;
  ivaAcredCents: number;
  isrRetFavorCents: number;
  isrRetPorPagarCents: number;
  ivaRetPorPagarCents: number;
  ingresosPeriodoCents: number;
  ingresosAcumCents: number;
  deduccionesPeriodoCents: number;
  deduccionesAcumCents: number;
}

export function accumulateCompanyCfdisForMonitor(
  cfdisData: readonly Record<string, unknown>[],
  companyId: string,
  ejercicio: number,
  periodo: number,
  isCashBasis: boolean,
  previous?: MonitorCfdiAccumulated
): MonitorCfdiAccumulated {
  const acc: MonitorCfdiAccumulated = previous ? { ...previous } : {
    pendingCfdisCount: 0, monthCfdisCount: 0, efosAlertsCount: 0,
    ivaTrasCents: 0, ivaAcredCents: 0, isrRetFavorCents: 0,
    isrRetPorPagarCents: 0, ivaRetPorPagarCents: 0,
    ingresosPeriodoCents: 0, ingresosAcumCents: 0,
    deduccionesPeriodoCents: 0, deduccionesAcumCents: 0
  };

  for (const c of cfdisData) {
    if (c.company_id !== companyId) continue;
    if (c.status_sat === 'CANCELADO' || c.tipo_comprobante === 'T') continue;
    const efos = String(c.validacion_efos ?? '').toUpperCase();
    if (efos.includes('DEFINITIVO') || efos.includes('PRESUNTO')) acc.efosAlertsCount += 1;

    const doc = buildSyntheticCfdiForMonitor(c);
    const isRep = doc.tipoComprobante === 'P';
    if (!c.tipo_cambio_invalido && pendingForJournal(doc)) acc.pendingCfdisCount += 1;

    const effDate = (isRep || doc.tipoComprobante === 'N') ? doc.fechaPago || doc.fecha : doc.fecha;
    const cal = parseValidMonitorCalendarDate(effDate);
    if (!cal || cal.year !== ejercicio || cal.month > periodo) continue;

    const isCurrentPeriod = cal.month === periodo;
    if (isCurrentPeriod) acc.monthCfdisCount += 1;
    // El CFDI existe en el mes aunque aún no tenga equivalencia válida en MXN.
    if (c.tipo_cambio_invalido) continue;
    const tc = getCfdiExchangeRate(doc);
    const repAmounts = isRep ? resolveRepAmountsCents(doc, tc) : null;
    const isFlow = doc.metodoPago === 'PUE' || isRep;
    const sign = doc.tipoComprobante === 'E' ? -1 : 1;
    const netBaseC = isRep
      ? (repAmounts?.baseCents ?? 0) * sign
      : toCents((doc.subtotal - doc.descuento) * tc) * sign;
    const ivaC = isRep
      ? (repAmounts?.ivaCents ?? 0) * sign
      : toCents(doc.ivaTrasladado * tc) * sign;

    if (doc.direction === 'EMITIDO') {
      // En devengo la venta ya se reconoció al emitir la factura. El REP sólo mueve impuestos de flujo.
      if (isCashBasis ? isFlow : !isRep) {
        acc.ingresosAcumCents += netBaseC;
        if (isCurrentPeriod) acc.ingresosPeriodoCents += netBaseC;
      }
      if (isFlow && isCurrentPeriod) {
        acc.ivaTrasCents += ivaC;
        acc.isrRetFavorCents += toCents(doc.isrRetenido * tc) * sign;
      }
    } else if (isFlow) {
      acc.deduccionesAcumCents += netBaseC;
      if (isCurrentPeriod) {
        acc.deduccionesPeriodoCents += netBaseC;
        acc.ivaAcredCents += ivaC - toCents(doc.ivaRetenido * tc) * sign;
        acc.isrRetPorPagarCents += toCents(doc.isrRetenido * tc) * sign;
        acc.ivaRetPorPagarCents += toCents(doc.ivaRetenido * tc) * sign;
      }
    }
  }

  return acc;
}
