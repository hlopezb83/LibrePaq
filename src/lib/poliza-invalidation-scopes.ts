import type { QueryClient } from '@tanstack/react-query';
import { invalidateAccountingQueries, type AccountingQueryScope } from './api-client';

export const POLIZA_INVALIDATION_SCOPES: ReadonlyArray<AccountingQueryScope> = [
  'polizas',
  'poliza-preview',
  'inventory-cost',
  'accounts',
  'account-ledger',
  'reports',
  'reports-by-segment',
  'dashboard',
  'cfdis',
  'bank-reconciliation',
  'cxc-cxp-bank-lines',
  'deliverables-bank-recon',
  'fiscal-workpaper',
  'diot',
  'sat-xml',
  'auxiliares-diario',
  'annual-tax',
  'cxc-cxp',
  'fixed-assets',
  'catalog-replace-eligibility'
];

/**
 * Invalida de forma canónica todas las consultas derivadas de pólizas/asientos
 * acotadas estrictamente a la empresa (`companyId`) indicada.
 */
export function invalidatePolizaRelatedQueries(
  queryClient: QueryClient,
  companyId: string,
  extraScopes: ReadonlyArray<AccountingQueryScope> = []
): void {
  if (!companyId) return;
  const scopes =
    extraScopes.length > 0
      ? Array.from(new Set([...POLIZA_INVALIDATION_SCOPES, ...extraScopes]))
      : POLIZA_INVALIDATION_SCOPES;
  invalidateAccountingQueries(queryClient, scopes, companyId);
}
