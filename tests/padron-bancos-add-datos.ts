import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import type { Account, AccountWithBalance } from '../src/shared/types';
import { makeCfdi } from './cfdi-escenarios';

export const baseAccounts: AccountWithBalance[] = BASE_COMPANY_ACCOUNTS.map(a => ({
  ...a, companyId: 'comp-1', id: 'acc-' + a.code, initialBalance: 0, initialBalanceComputed: 0,
  finalBalance: 0, periodCharges: 0, periodCredits: 0
}));
export const primary = baseAccounts.find(a => a.code === '102-01-001')!;
export const payroll = baseAccounts.find(a => a.code === '102-01-002')!;
export const cash = baseAccounts.find(a => a.code === '101-01-001')!;
export const expense = baseAccounts.find(a => a.code === '601-01-003')!;
export const payable = baseAccounts.find(a => a.code === '201-01-001')!;
export function bank(code: string, extra: Partial<Account> = {}): AccountWithBalance {
  return {
    ...primary, code, name: 'Banco ' + code, id: 'acc-' + code, parentCode: null, bankEligibility: 'verified',
    bankValidFrom: '2026-10-01', bankValidTo: '2026-10-31', ...extra
  };
}
export const mxn = bank('102-01-003');
export const custom = bank('AUX-MXN-005');
export const usd = bank('AUX-USD-006', { currency: 'USD' });
export const closed = bank('102-01-007', { bankEligibility: 'suspended' });
export const registry = [
  ...baseAccounts.map(a => ({ ...a, bankEligibility: 'unverified' as const })), mxn, custom, usd, closed
];
export const doc = makeCfdi({ fecha: '2026-10-15T12:00:00' });
export const invoice = { ...doc, metodoPago: 'PPD' as const, formaPago: '99' };
export function paymentNode(form: string, amount = 1160, currency = 'MXN', rate = 1) {
  return `<pago20:Pago FechaPago="2026-10-31T08:00:00" FormaDePagoP="${form}" MonedaP="${currency}" Monto="${amount}" TipoCambioP="${rate}"/>`;
}
export const rep = (payments: string) => makeCfdi({
  tipoComprobante: 'P', fecha: '2026-11-03', fechaPago: '2026-10-31', formaPago: '99', total: 1160,
  xmlRaw: '<cfdi:Comprobante><cfdi:Complemento><pago20:Pagos>' + payments + '</pago20:Pagos></cfdi:Complemento></cfdi:Comprobante>'
});
