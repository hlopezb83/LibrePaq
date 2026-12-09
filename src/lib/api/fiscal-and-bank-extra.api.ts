import type {
  BankReconciliationResponse,
  FixedAssetCategory,
  FixedAssetRecord,
  FixedAssetsResponse,
  PeriodLock,
  VehicleCapType
} from '../../shared/types';
import type { PayrollPeriodSettingsRecord } from '../data-client.types';
import {
  readLocalDeliverableBranding,
  writeLocalDeliverableBranding,
  type DeliverableBrandingConfig
} from '../deliverable-branding';
import { resolveDofMonthlyFallback, type DofRateLookupResult } from '../dof-rates';
import {
  normalizePayrollSettingsRecord,
  readLocalPayrollSettings,
  writeLocalPayrollSettings
} from '../payroll-settings-storage';
import { buildPeriodQuery, fetchWithTimeout, getAuthHeaders, handleResponse } from './api-helpers';

export interface UpdateFixedAssetApiPayload {
  codigo?: string;
  nombre?: string;
  categoria?: FixedAssetCategory;
  fechaAdquisicion?: string;
  montoOriginalInversion?: number;
  tasaAnualPct?: number;
  mesesDepreciadosPrevios?: number;
  inpcAdquisicion?: number;
  inpcMedioPeriodo?: number;
  estatus?: FixedAssetRecord['estatus'];
  vehicleCapType?: VehicleCapType | null;
}

export const fiscalAndBankExtraApi = {
  manualMatchBankLine: (lineId: string, movementId: string) =>
    fetchWithTimeout(`/api/bank-reconciliation/${encodeURIComponent(lineId)}/manual-match`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ movementId })
    }).then((r) =>
      handleResponse<{ matched: boolean; reconciliation: BankReconciliationResponse }>(r)
    ),

  deleteBankStatementLine: (lineId: string) =>
    fetchWithTimeout(`/api/bank-reconciliation/${encodeURIComponent(lineId)}`, {
      method: 'DELETE',
      headers: getAuthHeaders()
    }).then((r) =>
      handleResponse<{ deleted: boolean; reconciliation: BankReconciliationResponse }>(r)
    ),

  saveBankClosureBalance: (
    companyId: string,
    accountId: string,
    ejercicio: number,
    periodo: number,
    saldoBancoCierre: number
  ) =>
    fetchWithTimeout('/api/bank-reconciliation/closure-balance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ companyId, accountId, ejercicio, periodo, saldoBancoCierre })
    }).then((r) => handleResponse<void>(r)),

  deleteBankClosureBalance: (
    companyId: string,
    accountId: string,
    ejercicio: number,
    periodo: number
  ) =>
    fetchWithTimeout('/api/bank-reconciliation/closure-balance', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ companyId, accountId, ejercicio, periodo, saldoBancoCierre: null })
    }).then((r) => handleResponse<void>(r)),

  updateFixedAsset: (
    assetId: string,
    payload: UpdateFixedAssetApiPayload,
    targetYear?: number,
    targetPeriod?: number
  ) =>
    fetchWithTimeout(`/api/fixed-assets/${encodeURIComponent(assetId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ ...payload, year: targetYear, period: targetPeriod })
    }).then((r) => handleResponse<FixedAssetsResponse>(r)),

  getPeriodLocksByYear: (companyId: string, ejercicio: number): Promise<PeriodLock[]> =>
    Promise.all(
      Array.from({ length: 13 }, (_, idx) =>
        fetchWithTimeout(`/api/period-locks?${buildPeriodQuery(companyId, ejercicio, idx + 1)}`, {
          headers: getAuthHeaders()
        }).then((r) => handleResponse<PeriodLock>(r))
      )
    ),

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
