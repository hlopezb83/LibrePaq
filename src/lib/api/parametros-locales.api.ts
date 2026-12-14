import type { PayrollPeriodSettingsRecord } from '../data-client.types';
import { readLocalDeliverableBranding, writeLocalDeliverableBranding, type DeliverableBrandingConfig } from '../deliverable-branding';
import { resolveDofMonthlyFallback, type DofRateLookupResult } from '../dof-rates';
import { normalizePayrollSettingsRecord, readLocalPayrollSettings, writeLocalPayrollSettings } from '../payroll-settings-storage';
export const localSettingsApi = {
  getPayrollPeriodSettings: async (
    companyId: string,
    ejercicio: number,
    periodo: number
  ): Promise<PayrollPeriodSettingsRecord> => readLocalPayrollSettings(companyId, ejercicio, periodo),

  savePayrollPeriodSettings: async (
    payload: PayrollPeriodSettingsRecord
  ): Promise<PayrollPeriodSettingsRecord> => {
    const normalized = normalizePayrollSettingsRecord(payload);
    writeLocalPayrollSettings(normalized);
    return normalized;
  },

  loadDeliverableBranding: async (
    companyId: string,
    options?: { organizationId?: string | null; year?: number; period?: number }
  ): Promise<DeliverableBrandingConfig> => readLocalDeliverableBranding(companyId, options),

  saveDeliverableBranding: async (
    companyId: string,
    config: DeliverableBrandingConfig,
    options?: {
      isReadOnly?: boolean;
      organizationId?: string | null;
      saveAtOrgLevel?: boolean;
      year?: number;
      period?: number;
    }
  ): Promise<{ savedToCloud: boolean }> => {
    if (!companyId || options?.isReadOnly) return { savedToCloud: false };
    writeLocalDeliverableBranding(companyId, config, options);
    return { savedToCloud: false };
  },

  fetchDofUsdRateForDate: async (isoDate: string): Promise<DofRateLookupResult> =>
    resolveDofMonthlyFallback(isoDate)
};
