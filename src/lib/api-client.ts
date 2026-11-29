import type { QueryClient } from '@tanstack/react-query';
import { handleResponse, buildPeriodQuery, getAuthHeaders, setApiAuthUser } from './api/api-helpers';
import { companiesAndAccountsApi } from './api/companies-and-accounts.api';
import { polizasAndCfdiApi } from './api/polizas-and-cfdi.api';
import { fiscalAndBankApi } from './api/fiscal-and-bank.api';
import { adminApi } from './api/admin.api';
import { fiscalLocalOpsApi } from './api/fiscal-local-ops.api';
import { isSupabaseConfigured } from './supabase';
import { supabaseCloudApi } from './supabase/supabase-client-facade';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { guestDemoApi } from './sandbox/guest-demo-api';
import {
  getReadOnlyWriteErrorMessage,
  isReadOnlyBlockedMethod,
  isReadOnlyWriteBlocked
} from './support-impersonation';

export { handleResponse, buildPeriodQuery, getAuthHeaders, setApiAuthUser };

export type AccountingQueryScope =
  | 'companies'
  | 'dashboard'
  | 'accounts'
  | 'account-ledger'
  | 'polizas'
  | 'cfdis'
  | 'reports'
  | 'diot'
  | 'bank-reconciliation'
  | 'fiel-status'
  | 'sat-requests'
  | 'period-lock'
  | 'third-parties'
  | 'fixed-assets'
  | 'fiscal-workpaper'
  | 'cxc-cxp'
  | 'sat-xml'
  | 'inventory-cost'
  | 'payroll-settings'
  | 'annual-tax'
  | 'auxiliares-diario'
  | 'accounting-rules'
  | 'custom-inpc'
  | 'annual-tax-losses'
  | 'business-segments'
  | 'reports-by-segment'
  | 'poliza-templates'
  | 'cxc-cxp-bank-lines'
  | 'deliverables-bank-recon'
  | 'catalog-replace-eligibility';

export const DEFAULT_ACCOUNTING_SCOPES: ReadonlyArray<AccountingQueryScope> = [
  'dashboard',
  'accounts',
  'account-ledger',
  'polizas',
  'cfdis',
  'reports',
  'diot',
  'bank-reconciliation',
  'fiel-status',
  'sat-requests',
  'period-lock',
  'third-parties',
  'fixed-assets',
  'fiscal-workpaper',
  'cxc-cxp',
  'sat-xml',
  'inventory-cost',
  'payroll-settings',
  'annual-tax',
  'auxiliares-diario',
  'accounting-rules',
  'custom-inpc',
  'annual-tax-losses',
  'business-segments',
  'reports-by-segment',
  'poliza-templates',
  'cxc-cxp-bank-lines',
  'deliverables-bank-recon',
  'catalog-replace-eligibility'
];

/**
 * H-16 (NASA Power of 10 Regla 6):
 * Invalidación selectiva de llaves de caché contables en React Query, evitando
 * recargar catálogos de empresas o vistas no relacionadas.
 */
export function invalidateAccountingQueries(
  queryClient: QueryClient,
  scopesOrCompanyId?: ReadonlyArray<AccountingQueryScope> | string,
  companyId?: string
): void {
  const scopes = Array.isArray(scopesOrCompanyId) ? scopesOrCompanyId : DEFAULT_ACCOUNTING_SCOPES;
  const targetCompanyId = typeof scopesOrCompanyId === 'string' ? scopesOrCompanyId : companyId;

  for (const key of scopes) {
    void queryClient.invalidateQueries({
      queryKey: targetCompanyId ? [key, targetCompanyId] : [key],
      refetchType: 'active'
    });
  }
}

/**
 * En producción (librepaq.com) o cuando se active la nube, enruta las consultas
 * directamente a Supabase PostgreSQL Cloud. En entorno local offline o tests,
 * utiliza el servidor local de alta velocidad.
 */
const shouldUseSupabase =
  typeof window !== 'undefined' &&
  isSupabaseConfigured &&
  (window.location.hostname !== 'localhost' || window.location.search.includes('cloud=true'));

export const localApiClient = {
  ...companiesAndAccountsApi,
  ...polizasAndCfdiApi,
  ...fiscalAndBankApi,
  ...fiscalLocalOpsApi,
  ...adminApi
};

const rawApiClient = shouldUseSupabase
  ? {
      ...localApiClient,
      ...supabaseCloudApi
    }
  : localApiClient;

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

export const apiClient: typeof rawApiClient = new Proxy(rawApiClient, {
  get(target, prop, receiver) {
    if (typeof prop === 'string' && isGuestDemoMode()) {
      const demoFn = Reflect.get(guestDemoApi, prop, guestDemoApi);
      if (typeof demoFn === 'function') {
        return (...args: unknown[]) => {
          if (isReadOnlyWriteBlocked() && isReadOnlyBlockedMethod(prop)) {
            return Promise.reject(new Error(getReadOnlyWriteErrorMessage()));
          }
          return (demoFn as (...fnArgs: unknown[]) => unknown).apply(guestDemoApi, args);
        };
      }
      const targetVal = Reflect.get(target, prop, receiver);
      if (typeof targetVal === 'function') {
        return (..._args: unknown[]) =>
          Promise.reject(
            new Error(`DEMO_SANDBOX_UNSUPPORTED: La operación "${prop}" requiere una cuenta registrada.`)
          );
      }
      return undefined;
    }
    const liveOwner =
      typeof prop === 'string' && shouldUseSupabase && hasOwn(supabaseCloudApi, prop)
        ? supabaseCloudApi
        : typeof prop === 'string' && hasOwn(localApiClient, prop)
          ? localApiClient
          : target;
    const value = Reflect.get(liveOwner, prop, liveOwner);
    if (typeof prop === 'string' && typeof value === 'function') {
      return (...args: unknown[]) => {
        if (isReadOnlyWriteBlocked() && isReadOnlyBlockedMethod(prop)) {
          return Promise.reject(new Error(getReadOnlyWriteErrorMessage()));
        }
        return (value as (...fnArgs: unknown[]) => unknown).apply(liveOwner, args);
      };
    }
    return value;
  }
});
