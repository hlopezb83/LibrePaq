import { BASE_COMPANY_ACCOUNTS, getSeedAccountsForPreset } from '../src/shared/catalogs/base-accounts.seed';
import type { AccountWithBalance, TaxParametersRecord } from '../src/shared/types';

const sinMovimientos = {
  initialBalanceComputed: 0,
  periodCharges: 0,
  periodCredits: 0,
  finalBalance: 0
};

export function makeSeedTrialBalance(companyId: string): AccountWithBalance[] {
  return BASE_COMPANY_ACCOUNTS.map((a) => ({
    ...a,
    id: `acc_${a.code}`,
    companyId,
    ...sinMovimientos
  }));
}

export function makeSeedCatalog(companyId: string): AccountWithBalance[] {
  return getSeedAccountsForPreset('SAT_STANDARD').map((a) => ({
    ...a,
    id: `${companyId}_${a.code}`,
    companyId,
    initialBalance: 0,
    ...sinMovimientos
  }));
}

export function cuentaCaja(companyId: string, overrides: Partial<AccountWithBalance>): AccountWithBalance {
  return {
    id: 'acc-1',
    companyId,
    code: '101-01-001',
    name: 'Caja',
    parentCode: null,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: '101.01',
    currency: 'MXN',
    initialBalance: 0,
    ...sinMovimientos,
    ...overrides
  };
}

export function cuentaDeReporte(
  companyId: string,
  overrides: Partial<AccountWithBalance> & Pick<AccountWithBalance, 'id' | 'code' | 'name' | 'type' | 'nature' | 'satGroupCode'>
): AccountWithBalance {
  return {
    companyId,
    parentCode: null,
    level: 3,
    isAffectable: true,
    currency: 'MXN',
    initialBalance: 0,
    ...sinMovimientos,
    ...overrides
  };
}

export function cuentaFiscal(
  companyId: string,
  code: string,
  name: string,
  type: AccountWithBalance['type'],
  nature: AccountWithBalance['nature'],
  satGroupCode: string,
  periodCharges = 0,
  periodCredits = 0
): AccountWithBalance {
  const finalBalance = nature === 'DEUDORA' ? periodCharges - periodCredits : periodCredits - periodCharges;
  return {
    id: `acc-${code}`,
    companyId,
    code,
    name,
    type,
    nature,
    parentCode: null,
    level: 3,
    isAffectable: true,
    satGroupCode,
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges,
    periodCredits,
    finalBalance
  };
}

export function makeParams(companyId: string): TaxParametersRecord {
  return {
    companyId,
    ejercicio: 2026,
    coeficienteUtilidad: 0.2,
    perdidasFiscalesPendientes: 0,
    ptuPagadaEjercicio: 0,
    saldoFavorIvaAnterior: 0,
    pagosProvisionalesAnteriores: 0,
    tipoCambioDofCierre: 19.85
  };
}
