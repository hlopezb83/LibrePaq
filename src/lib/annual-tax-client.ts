import type { FiscalLossCarryforward } from '../shared/types/fiscal-annual.types';
import { annualTaxApi } from './api/annual-tax.api';
import { fetchWithTimeout, getAuthHeaders, handleResponse } from './api/api-helpers';
import { isCloudBackendActive } from './supabase';
import { supabaseAnnualTax } from './supabase/supabase-annual-tax';
import { withGuestDemoClient } from './sandbox/guest-demo-proxy';
import { createReadOnlyGuardedClient } from './support-impersonation';

const rawAnnualTaxClient = {
  getAnnualTaxSummary: (companyId: string, ejercicio?: number) =>
    isCloudBackendActive()
      ? supabaseAnnualTax.getAnnualTaxSummary(companyId, ejercicio)
      : annualTaxApi.getAnnualTaxSummary(companyId, ejercicio),

  saveAnnualTaxInputs: (
    companyId: string,
    payload: Parameters<typeof annualTaxApi.saveAnnualTaxInputs>[1]
  ) =>
    isCloudBackendActive()
      ? supabaseAnnualTax.saveAnnualTaxInputs(companyId, payload)
      : annualTaxApi.saveAnnualTaxInputs(companyId, payload),

  listFiscalLosses: (companyId: string): Promise<FiscalLossCarryforward[]> =>
    isCloudBackendActive()
      ? supabaseAnnualTax.listFiscalLosses(companyId)
      : fetchWithTimeout(`/api/companies/${encodeURIComponent(companyId)}/annual-tax/losses`, {
          headers: getAuthHeaders()
        }).then((r) => handleResponse<FiscalLossCarryforward[]>(r)),

  upsertFiscalLoss: (
    companyId: string,
    payload: Omit<FiscalLossCarryforward, 'id' | 'companyId' | 'updatedAt'> & { id?: string; ejercicio?: number }
  ): Promise<FiscalLossCarryforward[]> =>
    isCloudBackendActive()
      ? supabaseAnnualTax.upsertFiscalLoss(companyId, payload)
      : fetchWithTimeout(`/api/companies/${encodeURIComponent(companyId)}/annual-tax/losses`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
          body: JSON.stringify(payload)
        }).then((r) => handleResponse<FiscalLossCarryforward[]>(r)),

  deleteFiscalLoss: (
    companyId: string,
    lossId: string,
    ejercicio?: number
  ): Promise<FiscalLossCarryforward[]> => {
    if (isCloudBackendActive()) return supabaseAnnualTax.deleteFiscalLoss(companyId, lossId, ejercicio);
    const q = ejercicio ? `?year=${encodeURIComponent(String(ejercicio))}` : '';
    return fetchWithTimeout(
      `/api/companies/${encodeURIComponent(companyId)}/annual-tax/losses/${encodeURIComponent(lossId)}${q}`,
      { method: 'DELETE', headers: getAuthHeaders() }
    ).then((r) => handleResponse<FiscalLossCarryforward[]>(r));
  }
};

export const annualTaxClient: typeof rawAnnualTaxClient = createReadOnlyGuardedClient(
  withGuestDemoClient(rawAnnualTaxClient),
  new Set(['saveAnnualTaxInputs', 'upsertFiscalLoss', 'deleteFiscalLoss'])
);
