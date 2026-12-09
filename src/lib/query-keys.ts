import type { AccountingQueryScope } from './api-client';

/**
 * Fábrica centralizada y fuertemente tipada de query keys para TanStack Query.
 * Garantiza prefijos consistentes por `companyId` para invalidación selectiva.
 */
export const queryKeys = {
  scopeRoot: (scope: AccountingQueryScope, companyId?: string) =>
    companyId ? ([scope, companyId] as const) : ([scope] as const),

  companies: (userScope?: string) =>
    userScope ? (['companies', userScope] as const) : (['companies'] as const),

  dashboard: (companyId: string, year?: number, period?: number) =>
    ['dashboard', companyId, year, period] as const,

  accounts: (companyId: string, year?: number, period?: number) =>
    ['accounts', companyId, year, period] as const,

  accountLedger: (
    companyId: string,
    accountId: string,
    year?: number,
    periodFrom?: number,
    periodTo?: number
  ) => ['account-ledger', companyId, accountId, year, periodFrom, periodTo] as const,

  polizas: (companyId: string, year?: number, period?: number | 'ALL') =>
    ['polizas', companyId, year, period] as const,

  polizaPreview: (companyId: string, polizaId?: string | null) =>
    ['poliza-preview', companyId, polizaId] as const,

  cfdis: (companyId: string, year?: number, period?: number) =>
    year !== undefined || period !== undefined
      ? (['cfdis', companyId, year, period] as const)
      : (['cfdis', companyId] as const),

  reports: (companyId: string, year?: number, period?: number, segmentId?: string | null) =>
    segmentId
      ? (['reports', companyId, year, period, segmentId] as const)
      : (['reports', companyId, year, period] as const),

  diot: (companyId: string, year?: number, period?: number) =>
    ['diot', companyId, year, period] as const,

  bankReconciliation: (
    companyId: string,
    accountId?: string,
    year?: number,
    period?: number
  ) => ['bank-reconciliation', companyId, accountId, year, period] as const,

  fielStatus: (companyId: string) => ['fiel-status', companyId] as const,
  satRequests: (companyId: string) => ['sat-requests', companyId] as const,

  periodLocksRoot: (companyId: string) => ['period-lock', companyId] as const,
  periodLock: (companyId: string, year?: number, period?: number) =>
    ['period-lock', companyId, year, period] as const,
  periodLocksByYear: (companyId: string, year?: number) =>
    ['period-lock', companyId, 'by-year', year] as const,

  thirdParties: (companyId: string) => ['third-parties', companyId] as const,
  fixedAssets: (companyId: string, year?: number, period?: number) =>
    ['fixed-assets', companyId, year, period] as const,
  fiscalWorkpaper: (companyId: string, year?: number, period?: number) =>
    ['fiscal-workpaper', companyId, year, period] as const,
  cxcCxp: (companyId: string, asOfIso?: string) =>
    ['cxc-cxp', companyId, asOfIso ?? 'today'] as const,
  satXml: (companyId: string, year?: number, period?: number) =>
    ['sat-xml', companyId, year, period] as const,
  inventoryCost: (companyId: string, year?: number, period?: number) =>
    ['inventory-cost', companyId, year, period] as const,
  payrollSettings: (companyId: string, year?: number, period?: number) =>
    ['payroll-settings', companyId, year, period] as const,
  annualTax: (companyId: string, year?: number) => ['annual-tax', companyId, year] as const,
  auxiliaresDiario: (
    companyId: string,
    year?: number,
    periodFrom?: number,
    periodTo?: number
  ) => ['auxiliares-diario', companyId, year, periodFrom, periodTo] as const,
  accountingRules: (companyId: string) => ['accounting-rules', companyId] as const,
  customInpc: (companyId?: string) => ['custom-inpc', companyId] as const,
  annualTaxLosses: (companyId: string) => ['annual-tax-losses', companyId] as const,
  businessSegments: (companyId: string) => ['business-segments', companyId] as const,
  reportsBySegment: (
    companyId: string,
    year?: number,
    period?: number,
    segmentId?: string
  ) => ['reports-by-segment', companyId, year, period, segmentId] as const,
  polizaTemplates: (companyId: string) => ['poliza-templates', companyId] as const,
  cxcCxpBankLines: (
    companyId: string,
    year?: number,
    period?: number,
    bankAccountIdsKey?: string
  ) => ['cxc-cxp-bank-lines', companyId, year, period, bankAccountIdsKey] as const,
  deliverablesBankRecon: (
    companyId: string,
    year?: number,
    period?: number,
    bankAccountIdsKey?: string
  ) => ['deliverables-bank-recon', companyId, year, period, bankAccountIdsKey] as const,
  catalogReplaceEligibility: (companyId: string, polizaCount?: number) =>
    ['catalog-replace-eligibility', companyId, polizaCount] as const,

  cloud69bCheck: (companyId: string, rfcsKey: string) =>
    ['cloud-69b-check', companyId, rfcsKey] as const
} as const;
