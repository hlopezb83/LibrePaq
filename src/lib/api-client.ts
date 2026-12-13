import type { QueryClient } from '@tanstack/react-query';
import { buildPeriodQuery, getAuthHeaders, handleResponse, setApiAuthUser } from './api/api-helpers';
import { localApiClient } from './api/local-client-facade';
import type { LibrePaqDataClient } from './data-client.types';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { loadGuestDemoApi } from './sandbox/guest-demo-proxy';
import { installBrowserSat69BStorage } from './sat-69b-storage';
import { isCloudBackendActive } from './supabase';

installBrowserSat69BStorage();
import { supabaseCloudApi } from './supabase/supabase-client-facade';
import {
  getReadOnlyWriteErrorMessage,
  isReadOnlyBlockedMethod,
  isReadOnlyWriteBlocked
} from './support-impersonation';

export { buildPeriodQuery, getAuthHeaders, handleResponse, localApiClient, setApiAuthUser };
export type { LibrePaqDataClient } from './data-client.types';

export type AccountingQueryScope =
  | 'companies'
  | 'dashboard'
  | 'accounts'
  | 'account-ledger'
  | 'polizas'
  | 'poliza-preview'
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
  'poliza-preview',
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

const shouldUseSupabase = isCloudBackendActive();

const rawApiClient: LibrePaqDataClient = shouldUseSupabase ? supabaseCloudApi : localApiClient;

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

const SYNC_DEMO_METHODS = new Set(['getBroadcastMessage', 'setBroadcastMessage']);

export const apiClient: LibrePaqDataClient = new Proxy(rawApiClient, {
  get(target, prop, receiver) {
    if (typeof prop === 'string' && isGuestDemoMode()) {
      if (prop === 'getBroadcastMessage') return () => null;
      if (prop === 'setBroadcastMessage') {
        return () => {
          if (isReadOnlyWriteBlocked()) throw new Error(getReadOnlyWriteErrorMessage());
        };
      }
      const targetVal = Reflect.get(target, prop, receiver);
      if (typeof targetVal === 'function' && !SYNC_DEMO_METHODS.has(prop)) {
        return async (...args: unknown[]) => {
          if (isReadOnlyWriteBlocked() && isReadOnlyBlockedMethod(prop)) {
            return Promise.reject(new Error(getReadOnlyWriteErrorMessage()));
          }
          const { guestDemoApi } = await loadGuestDemoApi();
          const demoFn = Reflect.get(guestDemoApi, prop, guestDemoApi);
          if (typeof demoFn === 'function') {
            return (demoFn as (...fnArgs: unknown[]) => unknown).apply(guestDemoApi, args);
          }
          return Promise.reject(
            new Error(`DEMO_SANDBOX_UNSUPPORTED: La operación "${prop}" requiere una cuenta registrada.`)
          );
        };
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
