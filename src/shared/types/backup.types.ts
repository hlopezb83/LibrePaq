import type { AccountingRuleRecord } from './accounting-rules.types';
import type { AnnualTaxInputs } from './annual-tax.types';
import type { BankN1MatchRecord } from './bank-n1.types';
import type { InventoryPeriodRecord } from './cost-of-sales.types';
import type { Account, CfdiDocument, Company, Poliza } from './core.types';
import type { CustomInpcEntry, FiscalLossCarryforward } from './fiscal-annual.types';
import type {
  BankStatementLine,
  FixedAssetRecord,
  PeriodLock,
  TaxParametersRecord,
  ThirdPartyRecord
} from './fiscal.types';
import type { BusinessSegment, PolizaTemplate } from './segments-templates.types';

export interface CompanyBackupBundle {
  version: '2.0' | '2.1';
  exportedAt: string;
  company: Company;
  accounts: Account[];
  cfdis: CfdiDocument[];
  polizas: Poliza[];
  thirdParties: ThirdPartyRecord[];
  fixedAssets: FixedAssetRecord[];
  periodLocks: PeriodLock[];
  taxParameters: TaxParametersRecord[];
  bankStatementLines?: BankStatementLine[];
  accountingRules?: AccountingRuleRecord[];
  annualTaxSnapshots?: AnnualTaxInputs[];
  inventoryPeriods?: InventoryPeriodRecord[];
  bankStatementMatches?: BankN1MatchRecord[];
  businessSegments?: BusinessSegment[];
  polizaTemplates?: PolizaTemplate[];
  customInpcEntries?: CustomInpcEntry[];
  fiscalLossCarryforwards?: FiscalLossCarryforward[];
}
