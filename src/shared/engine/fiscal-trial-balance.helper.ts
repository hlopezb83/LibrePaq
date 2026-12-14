import type { AccountWithBalance, Poliza } from '../types';
import { fromCents, sumCents, toCents } from './invariants-and-math';
export { resolveOpenUsdPpdCfdis, hasUnpaidPpdInvoicesByDirection } from './fiscal-pending-invoices';

export { computeFixedAssetsCashBasisDeductionCents } from './fiscal-trial-balance-assets.helper';

export function isNonCfdiCashDeductionAccount(a: AccountWithBalance): boolean {
  const sat = (a.satGroupCode ?? '').trim();
  const lower = a.name.toLowerCase();
  if (
    ['601-01-007', '601-01-008', '601-01-011', '601-01-012', '601-02-001', '601-02-002', '601-26-001', '601-58-001'].includes(a.code) ||
    ['601.26', '601.27', '601.28', '601.29', '601.58'].includes(sat) ||
    sat.startsWith('613')
  ) {
    return true;
  }
  if ((a.code === '601-01-009' || a.code === '601-01-010') && sat !== '601.48' && sat !== '601.52') {
    return true;
  }
  return /imss|infonavit|\bsar\b|\brcv\b|\bisn\b|impuesto sobre n[oó]mina|cuota.*patron|depreciaci[oó]n\s*(fiscal|autorizada)|deducci[oó]n\s*(fiscal|de\s*inversiones)/i.test(
    lower
  );
}

export function reconstructGrossIvaAfterProvision(
  trialBalance: readonly AccountWithBalance[],
  ivaCobradoAccounts: readonly AccountWithBalance[],
  ivaPagadoAccounts: readonly AccountWithBalance[],
  periodPolizas?: readonly Poliza[]
): { tbIvaCobrado: number; tbIvaPagado: number } {
  const netCobradoCents = sumCents(ivaCobradoAccounts.map((a) => a.periodCredits - a.periodCharges));
  const netPagadoCents = sumCents(ivaPagadoAccounts.map((a) => a.periodCharges - a.periodCredits));

  if (periodPolizas && periodPolizas.length > 0) {
    const cobradoIds = new Set(ivaCobradoAccounts.map((a) => a.id));
    const pagadoIds = new Set(ivaPagadoAccounts.map((a) => a.id));
    const targetIds = new Set(
      trialBalance
        .filter(
          (a) =>
            a.isAffectable &&
            (a.code === '213-01-001' || a.code === '113-01-001' || a.satGroupCode === '213.01' || a.satGroupCode === '113.01')
        )
        .map((a) => a.id)
    );
    let prov208CargoCents = 0;
    let prov118AbonoCents = 0;
    for (const p of periodPolizas) {
      const hasIvaRef = p.movements.some((m) => /^IVA-M\d+/i.test(m.referencia || ''));
      const hasIvaAcc = p.movements.some(
        (m) =>
          cobradoIds.has(m.accountId) ||
          pagadoIds.has(m.accountId) ||
          m.accountCode?.startsWith('208-01') ||
          m.accountCode?.startsWith('118-01') ||
          m.accountCode?.startsWith('118-02')
      );
      const hasOffsetAcc = p.movements.some(
        (m) => targetIds.has(m.accountId) || m.accountCode === '213-01-001' || m.accountCode === '113-01-001'
      );
      if (!hasIvaRef && !(hasIvaAcc && hasOffsetAcc)) continue;
      for (const m of p.movements) {
        if (cobradoIds.has(m.accountId) || m.accountCode?.startsWith('208-01')) {
          prov208CargoCents += toCents(m.cargo);
        } else if (pagadoIds.has(m.accountId) || m.accountCode?.startsWith('118-01') || m.accountCode?.startsWith('118-02')) {
          prov118AbonoCents += toCents(m.abono);
        }
      }
    }
    return {
      tbIvaCobrado: fromCents(Math.max(0, netCobradoCents + prov208CargoCents)),
      tbIvaPagado: fromCents(Math.max(0, netPagadoCents + prov118AbonoCents))
    };
  }

  const sum208ChargesCents = sumCents(ivaCobradoAccounts.map((a) => a.periodCharges));
  const sum118CreditsCents = sumCents(ivaPagadoAccounts.map((a) => a.periodCredits));
  const prov213CreditCents = sumCents(
    trialBalance
      .filter((a) => a.isAffectable && (a.code === '213-01-001' || a.satGroupCode === '213.01'))
      .map((a) => a.periodCredits)
  );
  const prov113DebitCents = sumCents(
    trialBalance
      .filter((a) => a.isAffectable && (a.code === '113-01-001' || a.satGroupCode === '113.01'))
      .map((a) => a.periodCharges)
  );
  const matchesOffset =
    (prov213CreditCents > 0 || prov113DebitCents > 0) &&
    (sum208ChargesCents > 0 || sum118CreditsCents > 0) &&
    Math.abs(sum208ChargesCents - sum118CreditsCents - (prov213CreditCents - prov113DebitCents)) <= 100;

  return {
    tbIvaCobrado: fromCents(Math.max(0, netCobradoCents + (matchesOffset ? sum208ChargesCents : 0))),
    tbIvaPagado: fromCents(Math.max(0, netPagadoCents + (matchesOffset ? sum118CreditsCents : 0)))
  };
}

export function isIvaRetentionAccount(a: AccountWithBalance): boolean {
  const sat = (a.satGroupCode ?? '').trim();
  if (sat === '216.10') return true;
  if (sat.startsWith('216.') && sat !== '216.10') return false;
  if (a.code === '216-01-002') return true;
  if (a.code === '216-01-006') return false;
  const lower = a.name.toLowerCase();
  return lower.includes('iva') && !lower.includes('isr');
}

export function resolve216SatGroupCode(a: AccountWithBalance): string {
  const sat = (a.satGroupCode ?? '').trim();
  if (sat) return sat;
  if (a.code === '216-01-006' || a.name.toLowerCase().includes('asimilad')) return '216.02';
  if (a.code === '216-01-003') return '216.03';
  if (a.code === '216-01-004') return '216.04';
  if (a.code === '216-01-005') return '216.09';
  return isIvaRetentionAccount(a) ? '216.10' : '216.01';
}

export function isImss216Account(a: AccountWithBalance): boolean {
  const sat = (a.satGroupCode ?? '').trim();
  const lower = a.name.toLowerCase();
  return sat === '216.11' && (!lower.includes('isr') || lower.includes('imss'));
}

export function isPpdPendingRetentionAccount(a: AccountWithBalance): boolean {
  const code = a.code.trim();
  const lower = a.name.toLowerCase();
  return code.startsWith('216-02') || lower.includes('ppd') || lower.includes('pendiente de pago');
}

export function extractContaminated113PeriodCents(
  accIsrFavor: AccountWithBalance | undefined,
  periodPolizas?: readonly Poliza[]
): number {
  if (!accIsrFavor || !periodPolizas || periodPolizas.length === 0) return 0;
  let contaminatedCents = 0;
  for (const p of periodPolizas) {
    for (const m of p.movements) {
      if (m.accountId !== accIsrFavor.id && m.accountCode !== accIsrFavor.code) continue;
      const lower = (m.concepto || '').toLowerCase();
      if (lower.includes('subsidio al empleo') || lower.includes('impuesto local')) {
        contaminatedCents += Math.max(0, toCents(m.cargo));
      }
    }
  }
  return contaminatedCents;
}
