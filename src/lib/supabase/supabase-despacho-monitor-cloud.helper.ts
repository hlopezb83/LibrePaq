import type { SupabaseClient } from '@supabase/supabase-js';
import { parseCalendarDate } from '../../shared/date-utils';
import { toCents } from '../../shared/accounting-engine';
import {
  extractBreakdownCents,
  getCfdiExchangeRate,
  resolveRepBaseCents
} from '../../shared/engine/cash-basis-fiscal.helper';
import { resolveDrPaidMxnForDiot } from '../../shared/engine/diot-pago-amounts';
import type { CfdiDocument, CfdiRelatedDoc, CfdiTaxBreakdown, Company } from '../../shared/types';

export interface RpcMonitorSummaryRow {
  company_id: string;
  pending_cfdis_count: number;
  month_cfdis_count: number;
  efos_alerts_count: number;
  pending_bank_lines_count: number;
  period_locked: boolean;
  has_saved_tax_params: boolean;
  fiel_valid_to: string | null;
  has_fiel: boolean;
}

interface RelatedDocWithTraslados extends CfdiRelatedDoc {
  traslados?: Array<{ impuesto?: string; base?: number; importe?: number }>;
}

function parseJsonField<T>(raw: unknown): T | null {
  if (raw == null) return null;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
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

export async function fetchRpcMonitorSummaryByPeriod(
  client: SupabaseClient,
  companies: readonly Company[]
): Promise<{ rpcMap: Map<string, RpcMonitorSummaryRow>; allRpcSucceeded: boolean }> {
  const periodGroups = new Map<string, { year: number; period: number; companyIds: Set<string> }>();
  for (const c of companies) {
    const year = c.currentYear || 2026;
    const period = c.currentPeriod || 10;
    const key = `${year}:${period}`;
    const group = periodGroups.get(key) ?? { year, period, companyIds: new Set<string>() };
    group.companyIds.add(c.id);
    periodGroups.set(key, group);
  }

  const rpcMap = new Map<string, RpcMonitorSummaryRow>();
  let allRpcSucceeded = true;

  await Promise.all(
    Array.from(periodGroups.values()).map(async (group) => {
      const res = await client.rpc('get_despacho_monitor_summary', {
        p_ejercicio: group.year,
        p_periodo: group.period
      });
      if (res.error || !Array.isArray(res.data)) {
        allRpcSucceeded = false;
        return;
      }
      for (const row of res.data as RpcMonitorSummaryRow[]) {
        const cid = String(row.company_id);
        if (group.companyIds.has(cid)) {
          rpcMap.set(cid, row);
        }
      }
    })
  );

  return { rpcMap, allRpcSucceeded };
}

function buildSyntheticCfdiForMonitor(row: Record<string, unknown>): CfdiDocument {
  const relatedDocs = parseJsonField<CfdiRelatedDoc[]>(row.related_docs);
  const taxBreakdown = parseJsonField<CfdiTaxBreakdown>(row.tax_breakdown);
  return {
    id: String(row.id ?? ''),
    companyId: String(row.company_id ?? ''),
    uuid: '',
    fecha: String(row.fecha ?? ''),
    fechaPago: row.fecha_pago ? String(row.fecha_pago) : null,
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
  const related = (doc.relatedDocs ?? []) as RelatedDocWithTraslados[];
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
  isCashBasis: boolean
): MonitorCfdiAccumulated {
  const acc: MonitorCfdiAccumulated = {
    pendingCfdisCount: 0, monthCfdisCount: 0, efosAlertsCount: 0,
    ivaTrasCents: 0, ivaAcredCents: 0, isrRetFavorCents: 0,
    isrRetPorPagarCents: 0, ivaRetPorPagarCents: 0,
    ingresosPeriodoCents: 0, ingresosAcumCents: 0,
    deduccionesPeriodoCents: 0, deduccionesAcumCents: 0
  };

  for (const c of cfdisData) {
    if (c.company_id !== companyId) continue;
    if (c.status_sat === 'CANCELADO' || c.tipo_comprobante === 'T') continue;
    const efos = String(c.validacion_efos ?? '');
    if (efos === 'DEFINITIVO' || efos === 'PRESUNTO') acc.efosAlertsCount += 1;

    const doc = buildSyntheticCfdiForMonitor(c);
    const tc = getCfdiExchangeRate(doc);
    const isRep = doc.tipoComprobante === 'P';
    const repAmounts = isRep ? resolveRepAmountsCents(doc, tc) : null;
    const totalCents = toCents(doc.total);
    const effectiveTotalCents = isRep ? Math.max(totalCents, repAmounts?.paidCents ?? 0) : totalCents;
    if (!c.poliza_id && effectiveTotalCents > 0) acc.pendingCfdisCount += 1;

    const effDate = String(isRep ? (c.fecha_pago || c.fecha || '') : (c.fecha || ''));
    const cal = parseValidMonitorCalendarDate(effDate);
    if (!cal || cal.year !== ejercicio || cal.month > periodo) continue;

    const isCurrentPeriod = cal.month === periodo;
    if (isCurrentPeriod) acc.monthCfdisCount += 1;
    const isFlow = doc.metodoPago === 'PUE' || isRep;
    const sign = doc.tipoComprobante === 'E' ? -1 : 1;
    const netBaseC = isRep
      ? (repAmounts?.baseCents ?? 0) * sign
      : toCents((doc.subtotal - doc.descuento) * tc) * sign;
    const ivaC = isRep
      ? (repAmounts?.ivaCents ?? 0) * sign
      : toCents(doc.ivaTrasladado * tc) * sign;

    if (doc.direction === 'EMITIDO') {
      if (!isCashBasis || isFlow) {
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
        acc.ivaAcredCents += ivaC;
        acc.isrRetPorPagarCents += toCents(doc.isrRetenido * tc) * sign;
        acc.ivaRetPorPagarCents += toCents(doc.ivaRetenido * tc) * sign;
      }
    }
  }

  return acc;
}
