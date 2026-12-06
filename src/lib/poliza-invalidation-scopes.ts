import type { AccountingQueryScope } from './api-client';

export const POLIZA_INVALIDATION_SCOPES: ReadonlyArray<AccountingQueryScope> = [
  'polizas',
  'accounts',
  'account-ledger',
  'reports',
  'dashboard',
  'cfdis',
  'bank-reconciliation',
  'fiscal-workpaper',
  'diot',
  'sat-xml',
  'auxiliares-diario',
  'annual-tax',
  'cxc-cxp',
  'fixed-assets'
];
