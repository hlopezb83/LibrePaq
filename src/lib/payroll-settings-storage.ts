import { payrollSettings, readStoredValue } from './storage-contracts';
import { fromCents, toCents } from '../shared/engine/invariants-and-math';
import { MEXICO_ISN_RATES } from '../shared/engine/payroll-summary.engine';
import type { PayrollPeriodSettingsRecord } from './data-client.types';

const DEFAULT_STATE = 'CMX';
const inMemoryPayrollSettings = new Map<string, PayrollPeriodSettingsRecord>();

export function getDefaultIsnRate(stateCode: string): number {
  return MEXICO_ISN_RATES.find((s) => s.code === stateCode.toUpperCase())?.ratePct ?? 4.0;
}

export function buildPayrollSettingsKey(companyId: string, ejercicio: number, periodo: number): string {
  return `lp_payroll_settings_${companyId}_${ejercicio}_${periodo}`;
}

export function normalizePayrollSettingsRecord(
  payload: PayrollPeriodSettingsRecord
): PayrollPeriodSettingsRecord {
  const stateCode = (payload.stateCode || DEFAULT_STATE).toUpperCase();
  return {
    companyId: payload.companyId,
    ejercicio: Math.round(payload.ejercicio),
    periodo: Math.round(payload.periodo),
    stateCode,
    isnRate: Number.isFinite(payload.isnRate)
      ? Math.max(0, Number(payload.isnRate.toFixed(3)))
      : getDefaultIsnRate(stateCode),
    imssPatronal: fromCents(Math.max(0, toCents(payload.imssPatronal))),
    rcv: fromCents(Math.max(0, toCents(payload.rcv))),
    infonavit: fromCents(Math.max(0, toCents(payload.infonavit)))
  };
}

export function readLocalPayrollSettings(
  companyId: string,
  ejercicio: number,
  periodo: number
): PayrollPeriodSettingsRecord {
  const key = buildPayrollSettingsKey(companyId, ejercicio, periodo);
  const mem = inMemoryPayrollSettings.get(key);
  if (mem) return { ...mem };
  const fallback: PayrollPeriodSettingsRecord = {
    companyId,
    ejercicio,
    periodo,
    stateCode: DEFAULT_STATE,
    isnRate: getDefaultIsnRate(DEFAULT_STATE),
    imssPatronal: 0,
    rcv: 0,
    infonavit: 0
  };
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = readStoredValue(raw, payrollSettings);
    if (!parsed || (parsed.companyId != null && parsed.companyId !== companyId)
      || (parsed.ejercicio != null && parsed.ejercicio !== ejercicio)
      || (parsed.periodo != null && parsed.periodo !== periodo)) return fallback;
    const stateCode = (parsed.stateCode || DEFAULT_STATE).toUpperCase();
    return {
      companyId,
      ejercicio,
      periodo,
      stateCode,
      isnRate: Number.isFinite(Number(parsed.isnRate))
        ? Math.max(0, Number(parsed.isnRate))
        : getDefaultIsnRate(stateCode),
      imssPatronal: fromCents(Math.max(0, toCents(Number(parsed.imssPatronal ?? 0)))),
      rcv: fromCents(Math.max(0, toCents(Number(parsed.rcv ?? 0)))),
      infonavit: fromCents(Math.max(0, toCents(Number(parsed.infonavit ?? 0))))
    };
  } catch {
    return fallback;
  }
}

export function writeLocalPayrollSettings(record: PayrollPeriodSettingsRecord): void {
  const key = buildPayrollSettingsKey(record.companyId, record.ejercicio, record.periodo);
  inMemoryPayrollSettings.set(key, { ...record });
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(record));
  } catch {
    // Ignore quota/storage errors
  }
}
