import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { createReadOnlyGuardedClient } from '../support-impersonation';
import { supabase } from '../supabase';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { PayrollPeriodSettingsRecord } from '../data-client.types';
import {
  getDefaultIsnRate,
  normalizePayrollSettingsRecord,
  readLocalPayrollSettings,
  writeLocalPayrollSettings
} from '../payroll-settings-storage';
import { assertSupabasePeriodOpen } from './supabase-polizas-mappers';

export type { PayrollPeriodSettingsRecord };

const DEFAULT_STATE = 'CMX';

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code || '';
  const msg = (error.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('payroll_period_settings') && msg.includes('does not exist'))
  );
}

async function hasActiveSupabaseSession(): Promise<boolean> {
  if (!supabase || isGuestDemoMode()) return false;
  try {
    const { data } = await supabase.auth.getSession();
    return Boolean(data?.session);
  } catch {
    return false;
  }
}

export async function getPayrollPeriodSettings(
  companyId: string,
  ejercicio: number,
  periodo: number
): Promise<PayrollPeriodSettingsRecord> {
  if (!companyId || !(await hasActiveSupabaseSession()) || !supabase) {
    return readLocalPayrollSettings(companyId, ejercicio, periodo);
  }

  const { data, error } = await supabase
    .from('payroll_period_settings')
    .select('*')
    .eq('company_id', companyId)
    .eq('ejercicio', ejercicio)
    .eq('periodo', periodo)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) {
      return readLocalPayrollSettings(companyId, ejercicio, periodo);
    }
    throw new Error(error.message);
  }

  if (!data) {
    return readLocalPayrollSettings(companyId, ejercicio, periodo);
  }

  const stateCode = String(data.state_code || DEFAULT_STATE).toUpperCase();
  const record: PayrollPeriodSettingsRecord = {
    companyId,
    ejercicio,
    periodo,
    stateCode,
    isnRate: Number.isFinite(Number(data.isn_rate))
      ? Math.max(0, Number(data.isn_rate))
      : getDefaultIsnRate(stateCode),
    imssPatronal: fromCents(Math.max(0, toCents(Number(data.imss_patronal ?? 0)))),
    rcv: fromCents(Math.max(0, toCents(Number(data.rcv ?? 0)))),
    infonavit: fromCents(Math.max(0, toCents(Number(data.infonavit ?? 0))))
  };
  writeLocalPayrollSettings(record);
  return record;
}

const rawPayrollSettingsWriter = {
  async savePayrollPeriodSettings(
    payload: PayrollPeriodSettingsRecord
  ): Promise<PayrollPeriodSettingsRecord> {
    const normalized = normalizePayrollSettingsRecord(payload);

    const activeSession = await hasActiveSupabaseSession();
    if (activeSession && supabase) {
      await assertSupabasePeriodOpen(normalized.companyId, normalized.ejercicio, normalized.periodo);
    }

    writeLocalPayrollSettings(normalized);

    if (!activeSession || !supabase) return normalized;

    const { error } = await supabase.from('payroll_period_settings').upsert(
      {
        company_id: normalized.companyId,
        ejercicio: normalized.ejercicio,
        periodo: normalized.periodo,
        state_code: normalized.stateCode,
        isn_rate: normalized.isnRate,
        imss_patronal: normalized.imssPatronal,
        rcv: normalized.rcv,
        infonavit: normalized.infonavit,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'company_id,ejercicio,periodo' }
    );

    if (error) {
      if (isMissingTableError(error)) return normalized;
      throw new Error(error.message);
    }
    return normalized;
  }
};

const guardedPayrollSettingsWriter = createReadOnlyGuardedClient(
  rawPayrollSettingsWriter,
  new Set(['savePayrollPeriodSettings'])
);

export async function savePayrollPeriodSettings(
  payload: PayrollPeriodSettingsRecord
): Promise<PayrollPeriodSettingsRecord> {
  return await guardedPayrollSettingsWriter.savePayrollPeriodSettings(payload);
}
