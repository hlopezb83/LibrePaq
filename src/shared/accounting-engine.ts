// ============================================================================
// Libre CONTPAQ (LibrePaq Pro) - Unified Accounting Engine Facade
// NASA Power of 10 Architecture: Zero Floating Drift & 100% Deterministic Math
// ============================================================================

export {
  AccountingInvariantError,
  assertAccountingInvariant,
  toCents,
  fromCents,
  sumCents,
  NEGATIVE_INITIAL_BALANCE_ALLOWED_TYPES,
  normalizeAccountInitialBalance,
  validateDoubleEntryMovements,
  validateAccountHierarchy
} from './engine/invariants-and-math';

export {
  resolveFiscalAccount,
  inferExpenseAccountForCfdi,
  buildAutoPolizaPlan,
  type AutoPolizaOverrides
} from './engine/auto-poliza.engine';

export {
  computeFixedAssetWithDepreciation,
  buildDepreciationPolizaPlan,
  computeFiscalWorkpaper,
  computeFiscalWorkpaperFromTrialBalance
} from './engine/fiscal.engine';

export {
  buildTaxProvisionMovements,
  buildExchangeFluctuationMovements
} from './engine/tax-provision.engine';

export { buildBankLinePolizaPlan } from './engine/bank-poliza-plan.engine';

export { buildYearCloseMovements } from './engine/year-close.engine';

export {
  validateRfcModulo11,
  calculateRfcCheckDigit,
  fixRfcCheckDigit,
  type RfcModulo11Result
} from './engine/rfc-validator';

export { computeCashBasisFiscalSummary } from './engine/cash-basis-fiscal.engine';

export { computeCxcCxpAging } from './engine/cxc-cxp.engine';
