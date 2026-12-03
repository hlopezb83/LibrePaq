import { supabase } from '../supabase';
import { fromCents } from '../../shared/accounting-engine';
import { computeFiscalWorkpaper } from '../../shared/engine/fiscal.engine';
import type { Company, TaxParametersRecord } from '../../shared/types';
import { fetchAllRows } from './supabase-pagination';
import {
  accumulateCompanyCfdisForMonitor,
  fetchRpcMonitorSummaryByPeriod
} from './supabase-despacho-monitor-cloud.helper';

export type FielTrafficLightStatus = 'VIGENTE' | 'POR_VENCER' | 'VENCIDA' | 'SIN_FIEL';
export type MonitorOverallStatus = 'VERDE' | 'AMARILLO' | 'ROJO';

export interface DespachoClientHealthRow {
  companyId: string;
  companyName: string;
  rfc: string;
  regimenFiscal: string;
  ejercicio: number;
  periodo: number;
  periodLockStatus: 'ABIERTO' | 'BLOQUEADO_SAT';
  pendingCfdisCount: number;
  monthCfdisCount?: number;
  efosAlertsCount?: number;
  pendingBankLinesCount: number;
  hasSavedTaxParams: boolean;
  ivaNetoAPagar: number;
  isrNetoAPagar: number;
  isrRetenidoPorPagar?: number;
  ivaRetenidoPorPagar?: number;
  dia17Ready: boolean;
  fielStatus: FielTrafficLightStatus;
  fielValidTo: string | null;
  fielDaysRemaining: number | null;
  overallTrafficLight: MonitorOverallStatus;
}

export function computeFielTrafficLight(
  validTo: string | null | undefined,
  hasCredentials: boolean,
  nowMs: number = Date.now()
): { status: FielTrafficLightStatus; daysRemaining: number | null } {
  if (!hasCredentials || !validTo) {
    return { status: 'SIN_FIEL', daysRemaining: null };
  }
  const expiresMs = Date.parse(validTo);
  if (!Number.isFinite(expiresMs)) {
    return { status: 'SIN_FIEL', daysRemaining: null };
  }
  const diffDays = Math.ceil((expiresMs - nowMs) / 86_400_000);
  if (diffDays <= 0) {
    return { status: 'VENCIDA', daysRemaining: diffDays };
  }
  if (diffDays <= 30) {
    return { status: 'POR_VENCER', daysRemaining: diffDays };
  }
  return { status: 'VIGENTE', daysRemaining: diffDays };
}

export function computeOverallClientTrafficLight(params: {
  fielStatus: FielTrafficLightStatus;
  pendingCfdisCount: number;
  monthCfdisCount?: number;
  efosAlertsCount?: number;
  pendingBankLinesCount: number;
  periodLockStatus: 'ABIERTO' | 'BLOQUEADO_SAT';
  dia17Ready: boolean;
}): MonitorOverallStatus {
  if (
    (params.efosAlertsCount ?? 0) > 0 ||
    params.fielStatus === 'VENCIDA' ||
    (params.pendingCfdisCount > 0 && params.periodLockStatus === 'BLOQUEADO_SAT')
  ) {
    return 'ROJO';
  }
  if (
    params.pendingCfdisCount > 0 ||
    params.pendingBankLinesCount > 0 ||
    !params.dia17Ready ||
    (params.monthCfdisCount !== undefined && params.monthCfdisCount === 0) ||
    params.fielStatus === 'POR_VENCER' ||
    params.fielStatus === 'SIN_FIEL'
  ) {
    return 'AMARILLO';
  }
  return 'VERDE';
}

function resolveMonitorTaxParams(
  taxMap: Map<string, TaxParametersRecord>,
  companyId: string,
  ejercicio: number,
  periodo: number
): TaxParametersRecord {
  const exact = taxMap.get(`${companyId}:${ejercicio}:${periodo}`);
  if (exact) return exact;
  for (let p = periodo - 1; p >= 1; p -= 1) {
    const prior = taxMap.get(`${companyId}:${ejercicio}:${p}`);
    if (prior) return prior;
  }
  const annual = taxMap.get(`${companyId}:${ejercicio}:0`);
  if (annual) return annual;
  return {
    companyId,
    ejercicio,
    periodo,
    coeficienteUtilidad: 0,
    perdidasFiscalesPendientes: 0,
    pagosProvisionalesAnteriores: 0,
    saldoFavorIvaAnterior: 0,
    tipoCambioDofCierre: 0,
    ptuPagadaEjercicio: 0
  };
}

export async function fetchDespachoMonitorCloud(
  companies: readonly Company[],
  clientOverride?: NonNullable<typeof supabase>
): Promise<DespachoClientHealthRow[]> {
  const client = clientOverride ?? supabase!;
  const ids = companies.map((c) => c.id);
  if (ids.length === 0) return [];

  const minYear = Math.min(...companies.map((c) => c.currentYear || 2026));
  const { rpcMap, allRpcSucceeded } = await fetchRpcMonitorSummaryByPeriod(client, companies);

  const [cfdisData, taxData, locksData, bankData, fielData] = await Promise.all([
    fetchAllRows<Record<string, unknown>>((from, to) =>
      client
        .from('cfdi_documents')
        .select('id, company_id, fecha, fecha_pago, tipo_comprobante, direction, metodo_pago, status_sat, validacion_efos, poliza_id, total, iva_trasladado, isr_retenido, iva_retenido, subtotal, descuento, moneda, tipo_cambio, related_docs, tax_breakdown')
        .in('company_id', ids)
        .gte('fecha', `${minYear - 1}-12-01`)
        .order('id', { ascending: true })
        .range(from, to)
    ),
    fetchAllRows<Record<string, unknown>>((from, to) =>
      client
        .from('tax_parameters')
        .select('company_id, ejercicio, periodo, coeficiente_utilidad, perdidas_fiscales_pendientes, pagos_provisionales_anteriores, saldo_favor_iva_anterior, tipo_cambio_dof_cierre, ptu_pagada_ejercicio')
        .in('company_id', ids)
        .gte('ejercicio', minYear)
        .order('company_id', { ascending: true })
        .range(from, to)
    ),
    allRpcSucceeded
      ? Promise.resolve([] as Record<string, unknown>[])
      : fetchAllRows<Record<string, unknown>>((from, to) =>
          client.from('period_locks').select('company_id, ejercicio, periodo, is_locked').in('company_id', ids).range(from, to)
        ),
    allRpcSucceeded
      ? Promise.resolve([] as Record<string, unknown>[])
      : fetchAllRows<Record<string, unknown>>((from, to) =>
          client.from('bank_statement_lines').select('id, company_id, ejercicio, periodo').in('company_id', ids).is('matched_movement_id', null).range(from, to)
        ),
    allRpcSucceeded
      ? Promise.resolve([] as Record<string, unknown>[])
      : fetchAllRows<Record<string, unknown>>((from, to) =>
          client.from('fiel_credentials').select('company_id, valid_to').in('company_id', ids).range(from, to)
        )
  ]);

  const lockMap = new Map<string, boolean>();
  for (const r of locksData) {
    lockMap.set(`${r.company_id}:${r.ejercicio}:${r.periodo}`, Boolean(r.is_locked));
  }

  const taxSet = new Set<string>();
  const taxMap = new Map<string, TaxParametersRecord>();
  for (const r of taxData) {
    const cid = String(r.company_id);
    const ej = Number(r.ejercicio);
    const per = Number(r.periodo ?? 0);
    const key = `${cid}:${ej}:${per}`;
    taxSet.add(key);
    taxMap.set(key, {
      companyId: cid, ejercicio: ej, periodo: per,
      coeficienteUtilidad: Number(r.coeficiente_utilidad ?? 0),
      perdidasFiscalesPendientes: Number(r.perdidas_fiscales_pendientes ?? 0),
      pagosProvisionalesAnteriores: Number(r.pagos_provisionales_anteriores ?? 0),
      saldoFavorIvaAnterior: Number(r.saldo_favor_iva_anterior ?? 0),
      tipoCambioDofCierre: Number(r.tipo_cambio_dof_cierre ?? 0),
      ptuPagadaEjercicio: Number(r.ptu_pagada_ejercicio ?? 0)
    });
  }

  const fielMap = new Map<string, string | null>();
  for (const r of fielData) {
    fielMap.set(String(r.company_id), r.valid_to ? String(r.valid_to) : null);
  }

  const nowMs = Date.now();
  return companies.map((comp) => {
    const ejercicio = comp.currentYear || 2026;
    const periodo = comp.currentPeriod || 10;
    const rpcRow = rpcMap.get(comp.id);
    const isLocked = rpcRow ? Boolean(rpcRow.period_locked) : (lockMap.get(`${comp.id}:${ejercicio}:${periodo}`) ?? false);
    const periodLockStatus: 'ABIERTO' | 'BLOQUEADO_SAT' = isLocked ? 'BLOQUEADO_SAT' : 'ABIERTO';
    const isCashBasis = comp.regimenFiscal.startsWith('626') || comp.rfc.trim().length === 13;

    const cfdiAcc = accumulateCompanyCfdisForMonitor(cfdisData, comp.id, ejercicio, periodo, isCashBasis);
    const pendingCfdisCount = rpcRow ? Number(rpcRow.pending_cfdis_count ?? cfdiAcc.pendingCfdisCount) : cfdiAcc.pendingCfdisCount;
    const monthCfdisCount = rpcRow ? Number(rpcRow.month_cfdis_count ?? cfdiAcc.monthCfdisCount) : cfdiAcc.monthCfdisCount;
    const efosAlertsCount = rpcRow ? Number(rpcRow.efos_alerts_count ?? cfdiAcc.efosAlertsCount) : cfdiAcc.efosAlertsCount;

    const pendingBankLinesCount = rpcRow
      ? Number(rpcRow.pending_bank_lines_count ?? 0)
      : bankData.filter((b) => b.company_id === comp.id && Number(b.ejercicio) === ejercicio && Number(b.periodo) === periodo).length;

    const hasSavedTaxParams = rpcRow
      ? Boolean(rpcRow.has_saved_tax_params)
      : taxSet.has(`${comp.id}:${ejercicio}:${periodo}`) || taxSet.has(`${comp.id}:${ejercicio}:0`);
    const resolvedParams = resolveMonitorTaxParams(taxMap, comp.id, ejercicio, periodo);
    const workpaper = computeFiscalWorkpaper({
      company: comp, ejercicio, periodo, parameters: resolvedParams,
      ingresosPeriodo: fromCents(cfdiAcc.ingresosPeriodoCents),
      ingresosAcumuladosEjercicio: fromCents(cfdiAcc.ingresosAcumCents),
      deduccionesAutorizadasPeriodo: fromCents(cfdiAcc.deduccionesPeriodoCents),
      deduccionesAcumuladasEjercicio: fromCents(cfdiAcc.deduccionesAcumCents),
      ivaTrasladadoCobrado: fromCents(cfdiAcc.ivaTrasCents),
      ivaAcreditablePagado: fromCents(cfdiAcc.ivaAcredCents),
      isrRetenidoPorPagar: fromCents(cfdiAcc.isrRetPorPagarCents),
      ivaRetenidoPorPagar: fromCents(cfdiAcc.ivaRetPorPagarCents),
      isrRetenidoFavorPeriodo: fromCents(cfdiAcc.isrRetFavorCents),
      usdCfdis: []
    });
    const ivaNetoAPagar = workpaper.ivaDefinitivo.ivaNetoAPagar;
    const isrNetoAPagar = workpaper.isrProvisional.isrNetoAPagar;
    const isrRetenidoPorPagar = workpaper.resumenLineaCapturaSat.retencionesIsrPorEnterar;
    const ivaRetenidoPorPagar = workpaper.resumenLineaCapturaSat.retencionesIvaPorEnterar;
    const dia17Ready = hasSavedTaxParams && (monthCfdisCount > 0 || cfdiAcc.ivaTrasCents > 0 || cfdiAcc.ivaAcredCents > 0);
    const validTo = rpcRow ? rpcRow.fiel_valid_to : (fielMap.has(comp.id) ? (fielMap.get(comp.id) ?? null) : null);
    const hasFiel = rpcRow ? Boolean(rpcRow.has_fiel) : fielMap.has(comp.id);
    const fiel = computeFielTrafficLight(validTo, hasFiel, nowMs);

    return {
      companyId: comp.id, companyName: comp.name, rfc: comp.rfc, regimenFiscal: comp.regimenFiscal,
      ejercicio, periodo, periodLockStatus, pendingCfdisCount, monthCfdisCount, efosAlertsCount,
      pendingBankLinesCount, hasSavedTaxParams, ivaNetoAPagar, isrNetoAPagar, isrRetenidoPorPagar, ivaRetenidoPorPagar,
      dia17Ready, fielStatus: fiel.status, fielValidTo: validTo, fielDaysRemaining: fiel.daysRemaining,
      overallTrafficLight: computeOverallClientTrafficLight({
        fielStatus: fiel.status, pendingCfdisCount, monthCfdisCount, efosAlertsCount, pendingBankLinesCount, periodLockStatus, dia17Ready
      })
    };
  });
}
