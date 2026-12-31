import type { CatalogPreset } from '../catalogs/base-accounts.seed';

export type AccountType =
  | 'ACTIVO'
  | 'PASIVO'
  | 'CAPITAL'
  | 'INGRESOS'
  | 'COSTOS'
  | 'GASTOS'
  | 'ORDEN';

export type AccountNature = 'DEUDORA' | 'ACREEDORA';

export type PolizaType = 'INGRESO' | 'EGRESO' | 'DIARIO' | 'ORDEN';

export interface Company {
  id: string;
  libreCargaEnabled?: boolean;
  name: string;
  rfc: string;
  regimenFiscal: string;
  codigoPostal: string;
  maskFormat: string;
  currentYear: number;
  currentPeriod: number;
  createdAt: string;
  userId?: string | null;
  organizationId?: string | null;
}

export interface CompanySetupOptions {
  catalogPreset?: CatalogPreset;
  initialBankName?: string;
  initialBankAccount?: string;
  initialBankBalance?: number;
  createOpeningEntry?: boolean;
  fielCerBase64?: string;
  fielKeyBase64?: string;
  fielPassword?: string;
}

export interface CompanyRegistration extends CompanySetupOptions {
  name: string;
  rfc: string;
  regimenFiscal: string;
  codigoPostal: string;
  currentYear?: number;
  currentPeriod?: number;
}

export interface AccountFields {
  companyId: string;
  code: string;
  name: string;
  parentCode: string | null;
  type: AccountType;
  nature: AccountNature;
  level: number;
  isAffectable: boolean;
  satGroupCode: string;
  currency: 'MXN' | 'USD';
  initialBalance: number;
}

export interface Account extends AccountFields {
  id: string;
  /** Present only when this company enforces its bank registry. */
  bankEligibility?: 'verified' | 'unverified' | 'suspended';
  bankValidFrom?: string;
  bankValidTo?: string;
  bankSourceId?: string;
  bankRegistered?: boolean;
  /** Local first use requires an explicit choice, without certifying an account. */
  bankChoiceRequired?: boolean;
}

export interface AccountWithBalance extends Account {
  initialBalanceComputed: number;
  periodCharges: number;
  periodCredits: number;
  finalBalance: number;
}

export type CatalogImportRow = {
  code: string;
  name: string;
  parentCode?: string | null;
  satGroupCode?: string;
  type?: AccountType;
  nature?: AccountNature;
  level?: number;
  isAffectable?: boolean;
  initialBalance?: number;
  currency?: 'MXN' | 'USD';
};

export type ReclassifyAccountInput = {
  companyId: string;
  fromAccountId: string;
  toAccountId: string;
  ejercicio: number;
  periodFrom?: number;
  periodTo?: number;
};

export interface ReclassifyAccountResult {
  updatedMovementsCount: number;
  affectedPolizasCount: number;
}
