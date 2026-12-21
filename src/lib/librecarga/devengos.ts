import type { Account } from '../../shared/types';
import { amountCents, fail } from './cuentas';
import { reviewError } from './erroresRevision';
import type { BridgeData, SourceKind } from './types';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export function accrual(kind: SourceKind) {
  return kind === 'accrual_cost' || kind === 'accrual_income' || kind === 'commission';
}

function cents(value?: number) {
  if (value == null || !Number.isFinite(value) || !Number.isSafeInteger(Math.round(value * 100))) return NaN;
  const n = amountCents(value);
  return n / 100 === value ? n : NaN;
}

// La misma comprobación alimenta el diagnóstico de grupo y la propuesta individual.
export function accrualIssue(kind: SourceKind, source: string, d: BridgeData) {
  if ((!accrual(kind) && kind !== 'commission_payment') || d.state === 'cancelled') return;
  if (d.state !== 'active' || d.issue || d.opening) return 'LC_ACCRUAL_STALE';
  if (d.currency === 'MXN' ? d.rate !== 1 : !['USD','EUR'].includes(d.currency) ||
    !Number.isFinite(d.rate) || !(Number(d.rate) > 1)) {
    return 'LC_BANK_CURRENCY';
  }
  const total = cents(d.amount);
  if (!(total > 0)) return kind.startsWith('commission') ? 'LC_COMMISSION_AMOUNT' : 'LC_ACCRUAL_SUPPORT';
  if (kind === 'commission' || kind === 'commission_payment') {
    const sourceOk = (s: string) => d.category === 'broker' ? s?.startsWith('broker:') && uuid.test(s.slice(7))
      : d.category === 'vendedor' && uuid.test(s);
    if (!sourceOk(source) || !uuid.test(d.thirdParty || '') || d.currency !== 'MXN') return 'LC_COMMISSION_SOURCE';
    if (kind === 'commission_payment') {
      const rows = d.commissions;
      if (!rows?.length || rows.some(r => !sourceOk(r.source) || !(cents(r.amount) > 0)) ||
        new Set(rows.map(r => r.source.toLowerCase())).size !== rows.length) return 'LC_COMMISSION_SOURCE';
      if (rows.reduce((sum, r) => sum + cents(r.amount), 0) !== total) return 'LC_COMMISSION_AMOUNT';
      if (d.bankId ? !d.support?.startsWith('bank:') || !uuid.test(d.support.slice(5))
        : !['EFECTIVO','01'].includes(d.method?.toUpperCase() || '') || !!d.support) return 'LC_COMMISSION_BANK_PENDING';
      return;
    }
    if (!uuid.test(d.support || '') || (d.paymentId != null && !uuid.test(d.paymentId))) return 'LC_COMMISSION_SOURCE';
  } else {
    const original = cents(d.originalAmount), covered = cents(d.coveredAmount);
    if (!uuid.test(source) || d.support !== source || !(covered >= 0) || original - covered !== total ||
      (covered > 0 ? !d.coveredOn : !!d.coveredOn)) return 'LC_ACCRUAL_SUPPORT';
  }
  const parts = d.allocations;
  if (!parts?.length || parts.some(a => !uuid.test(a.shipmentId) || typeof a.mode !== 'string' || !a.mode.trim() ||
    typeof a.reference !== 'string' || !a.reference.trim() ||
    !(cents(a.amount) > 0)) || parts.reduce((sum, a) => sum + cents(a.amount), 0) !== total) {
    return 'LC_ACCRUAL_SUPPORT';
  }
  const names = new Map<string, string>();
  for (const part of parts) {
    const shipment = part.shipmentId.toLowerCase(), key = JSON.stringify([part.mode, part.reference]);
    if (names.has(shipment) && names.get(shipment) !== key) return 'LC_ACCRUAL_SUPPORT';
    names.set(shipment, key);
  }
  return undefined;
}

export function validAccrualAccount(key: string, account: Account) {
  if (!account.isAffectable || /^10[12]([.-]|$)/.test(account.code)) return false;
  if (key === 'role:third_party') return ['ACTIVO', 'PASIVO'].includes(account.type);
  if (key === 'role:accrual_income') return account.type === 'ACTIVO';
  if (key === 'role:accrual_cost' || key === 'role:commission_payable') return account.type === 'PASIVO';
  if (key === 'role:revenue' || key.startsWith('category:accrual_income:')) return account.type === 'INGRESOS';
  return ['COSTOS', 'GASTOS'].includes(account.type);
}

export function validateAccrualAccount(key: string, account: Account) {
  if (!validAccrualAccount(key, account)) fail(reviewError('LC_ACCRUAL_ACCOUNT', false));
  return account;
}
