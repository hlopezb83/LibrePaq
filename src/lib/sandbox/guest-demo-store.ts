import type {
  Account,
  BankStatementLine,
  BusinessSegment,
  CfdiDocument,
  Company,
  CustomInpcEntry,
  FixedAssetRecord,
  PeriodLock,
  Poliza,
  PolizaTemplate,
  TaxParametersRecord,
  ThirdPartyRecord
} from '../../shared/types';
import type { AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import type { AnnualTaxInputs } from '../../shared/types/annual-tax.types';
import type { BankN1MatchRecord } from '../../shared/types/bank-n1.types';
import type { InventoryPeriodRecord } from '../../shared/types/cost-of-sales.types';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';
import { seedPf605DemoOrg } from './demo-seed-pf605';
import { seedPymeDemoOrg } from './demo-seed-pyme';
import { seedResicoDemoOrg } from './demo-seed-resico';
import { resetGuestDemoRbacState } from './guest-demo-rbac';

export interface GuestDemoState {
  companies: Company[];
  accounts: Account[];
  polizas: Poliza[];
  cfdis: CfdiDocument[];
  bankLines: BankStatementLine[];
  bankMatches: BankN1MatchRecord[];
  bankClosures: Record<string, number>;
  periodLocks: PeriodLock[];
  thirdParties: ThirdPartyRecord[];
  fixedAssets: FixedAssetRecord[];
  customInpcEntries: CustomInpcEntry[];
  taxParameters: TaxParametersRecord[];
  accountingRules: AccountingRuleRecord[];
  businessSegments: BusinessSegment[];
  polizaTemplates: PolizaTemplate[];
  annualSnapshots: AnnualTaxInputs[];
  inventoryPeriods: InventoryPeriodRecord[];
  fiscalLosses: FiscalLossCarryforward[];
}

function createInitialGuestDemoState(): GuestDemoState {
  const now = new Date();
  const year = now.getFullYear();
  const period = now.getMonth() + 1;
  const createdAt = now.toISOString();

  const bundles = [
    seedPymeDemoOrg(year, period, createdAt),
    seedResicoDemoOrg(year, period, createdAt),
    seedPf605DemoOrg(year, period, createdAt)
  ];

  return {
    companies: bundles.map((b) => b.company),
    accounts: bundles.flatMap((b) => b.accounts),
    polizas: bundles.flatMap((b) => b.polizas),
    cfdis: bundles.flatMap((b) => b.cfdis),
    bankLines: bundles.flatMap((b) => b.bankLines),
    bankMatches: bundles.flatMap((b) => b.bankMatches),
    bankClosures: {},
    periodLocks: [],
    thirdParties: bundles.flatMap((b) => b.thirdParties),
    fixedAssets: bundles.flatMap((b) => b.fixedAssets),
    customInpcEntries: [],
    taxParameters: bundles.flatMap((b) => b.taxParameters),
    accountingRules: [],
    businessSegments: bundles.flatMap((b) => b.businessSegments),
    polizaTemplates: bundles.flatMap((b) => b.polizaTemplates),
    annualSnapshots: [],
    inventoryPeriods: [],
    fiscalLosses: []
  };
}

let cachedState: GuestDemoState | null = null;

export function getGuestDemoState(): GuestDemoState {
  if (!cachedState) cachedState = createInitialGuestDemoState();
  return cachedState;
}

export function requireDemoCompany(companyId: string, state = getGuestDemoState()): Company {
  const company = state.companies.find((c) => c.id === companyId);
  if (!company) throw new Error('Empresa demo no encontrada');
  return company;
}

export function resetGuestDemoState(): void {
  cachedState = createInitialGuestDemoState();
  resetGuestDemoRbacState();
}

export function assertDemoPeriodOpen(companyId: string, ejercicio: number, periodo: number): void {
  const lock = getGuestDemoState().periodLocks.find(
    (l) => l.companyId === companyId && l.ejercicio === ejercicio && l.periodo === periodo
  );
  if (lock?.isLocked) {
    throw new Error(
      `PERIOD_LOCKED: El periodo ${String(periodo).padStart(2, '0')}/${ejercicio} está bloqueado ante el SAT.`
    );
  }
}
