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

export interface Account {
  id: string;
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
