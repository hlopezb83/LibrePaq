import { toCents } from '../shared/accounting-engine';
import type {
  AccountWithBalance,
  BankReconciliationResponse,
  Company,
  CfdiDocument,
  FielCredentialStatus,
  FiscalWorkpaperResponse,
  PeriodLock,
  TaxParametersRecord
} from '../shared/types';
import type {
  DespachoClientHealthRow,
  FielTrafficLightStatus,
  MonitorOverallStatus
} from './despacho-monitor.types';

export type { DespachoClientHealthRow, FielTrafficLightStatus, MonitorOverallStatus };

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

export interface DespachoMonitorDataSource {
  getPeriodLock: (companyId: string, year?: number, period?: number) => Promise<PeriodLock>;
  getMonitorCounts?: (companyId: string) => Promise<{ total: number; pending: number }>;
  getCfdis: (companyId: string) => Promise<CfdiDocument[]>;
  getAccounts: (companyId: string, year?: number, period?: number) => Promise<AccountWithBalance[]>;
  getTaxParameters: (companyId: string, year?: number, period?: number) => Promise<TaxParametersRecord>;
  getFielStatus: (companyId: string) => Promise<FielCredentialStatus>;
  getBankReconciliation: (
    companyId: string,
    accountId: string,
    year?: number,
    period?: number
  ) => Promise<BankReconciliationResponse>;
  getFiscalWorkpaper: (companyId: string, year?: number, period?: number) => Promise<FiscalWorkpaperResponse>;
}

/** Construye filas de salud del monitor de despacho usando un cliente de datos tipado. */
export async function buildDespachoMonitorRowsFromSource(
  companies: readonly Company[],
  source: DespachoMonitorDataSource
): Promise<DespachoClientHealthRow[]> {
  const nowMs = Date.now();
  return Promise.all(
    companies.map(async (comp) => {
      const ejercicio = comp.currentYear || 2026;
      const periodo = comp.currentPeriod || 10;
      const [lock, counts, accounts, taxParams, fiel] = await Promise.all([
        source.getPeriodLock(comp.id, ejercicio, periodo).catch(() => null),
        source.getMonitorCounts?.(comp.id) ?? source.getCfdis(comp.id).catch(() => []).then(cfdis => ({
          total: cfdis.length,
          pending: cfdis.filter(c => !c.polizaId && c.statusSat !== 'CANCELADO' && c.tipoComprobante !== 'T' &&
            toCents(c.total) > 0).length
        })),
        source.getAccounts(comp.id, ejercicio, periodo).catch(() => []),
        source.getTaxParameters(comp.id, ejercicio, periodo).catch(() => null),
        source.getFielStatus(comp.id).catch(() => null)
      ]);

      const bankAccounts = accounts.filter(
        (a) => a.code === '102-01-001' || (a.code.startsWith('102') && a.isAffectable)
      );
      const bankRecs = await Promise.all(
        bankAccounts.map((acc) =>
          source.getBankReconciliation(comp.id, acc.id, ejercicio, periodo).catch(() => null)
        )
      );
      const workpaper = await source.getFiscalWorkpaper(comp.id, ejercicio, periodo).catch(() => null);

      const periodLockStatus: 'ABIERTO' | 'BLOQUEADO_SAT' = lock?.isLocked ? 'BLOQUEADO_SAT' : 'ABIERTO';
      const pendingCfdisCount = counts.pending;
      const pendingBankLinesCount = bankRecs.reduce(
        (sum, rec) => sum + (rec?.summary.movimientosPendientesBanco ?? 0),
        0
      );
      const hasSavedTaxParams = Boolean(
        taxParams &&
          (taxParams.coeficienteUtilidad > 0 ||
            taxParams.tipoCambioDofCierre > 0 ||
            taxParams.saldoFavorIvaAnterior > 0 ||
            taxParams.pagosProvisionalesAnteriores > 0)
      );
      const ivaNetoAPagar = workpaper?.ivaDefinitivo.ivaNetoAPagar ?? 0;
      const isrNetoAPagar = workpaper?.isrProvisional.isrNetoAPagar ?? 0;
      const dia17Ready = Boolean(workpaper) && (hasSavedTaxParams || counts.total > 0);
      const fielLight = computeFielTrafficLight(fiel?.validTo, Boolean(fiel?.hasCredentials), nowMs);

      return {
        companyId: comp.id,
        companyName: comp.name,
        rfc: comp.rfc,
        regimenFiscal: comp.regimenFiscal,
        ejercicio,
        periodo,
        periodLockStatus,
        pendingCfdisCount,
        pendingBankLinesCount,
        hasSavedTaxParams,
        ivaNetoAPagar,
        isrNetoAPagar,
        dia17Ready,
        fielStatus: fielLight.status,
        fielValidTo: fiel?.validTo ?? null,
        fielDaysRemaining: fielLight.daysRemaining,
        overallTrafficLight: computeOverallClientTrafficLight({
          fielStatus: fielLight.status,
          pendingCfdisCount,
          pendingBankLinesCount,
          periodLockStatus,
          dia17Ready
        })
      };
    })
  );
}
