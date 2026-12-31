import { fromCents, sumCents, toCents } from './engine/invariants-and-math';
import type { MovementExtraFields, PolizaMovementWriteInput } from './types/core.types';
export type { PolizaMovementWriteInput };

export type BasicMovement = Pick<PolizaMovementWriteInput,
  'accountId' | 'referencia' | 'concepto' | 'cargo' | 'abono' | 'cfdiUuid'
>;

/** Campos de partida de la importación y el validador local de pólizas. */
export function basicMovement({ accountId, referencia, concepto, cargo, abono, cfdiUuid }: BasicMovement) {
  return { accountId, referencia, concepto, cargo, abono, cfdiUuid };
}

export function collectPolizaCfdiUuids(
  headerCfdiUuid?: string | null,
  headerCfdiUuids?: ReadonlyArray<string> | null,
  movements?: ReadonlyArray<{ cfdiUuid?: string | null }>
): string[] {
  const seen = new Set<string>();
  const add = (val?: string | null) => {
    const clean = val?.trim().toUpperCase();
    if (clean) seen.add(clean);
  };
  if (headerCfdiUuids) {
    for (const uuid of headerCfdiUuids) add(uuid);
  }
  add(headerCfdiUuid);
  if (movements) {
    for (const movement of movements) add(movement.cfdiUuid);
  }
  return Array.from(seen);
}

type MovementAmounts = ReadonlyArray<{ cargo: number; abono: number }>;

export function movementBalance(movements: MovementAmounts) {
  const charges = sumCents(movements.map(m => m.cargo));
  const credits = sumCents(movements.map(m => m.abono));
  return {
    diffCents: charges - credits,
    totals: {
      totalCargo: fromCents(charges),
      totalAbono: fromCents(credits),
      isBalanced: charges === credits && charges > 0
    }
  };
}

export function polizaTotals(movements: MovementAmounts) {
  const { totalCargo, totalAbono, isBalanced } = movementBalance(movements).totals;
  return { totalCargos: totalCargo, totalAbonos: totalAbono, isBalanced };
}

export function optionalMovementNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function optFxAmount(value: unknown): number | null {
  const n = optionalMovementNumber(value);
  return n === null ? null : fromCents(toCents(n));
}

export function optFxRate(value: unknown): number | null {
  const n = optionalMovementNumber(value);
  return n !== null && n > 0 ? Number(n.toFixed(6)) : null;
}

export function copyMovementExtras(m: MovementExtraFields): Required<MovementExtraFields> {
  return {
    paymentMethodSat: m.paymentMethodSat ?? null,
    bankCodeOri: m.bankCodeOri ?? null,
    accountOri: m.accountOri ?? null,
    bankCodeDest: m.bankCodeDest ?? null,
    accountDest: m.accountDest ?? null,
    beneficiaryName: m.beneficiaryName ?? null,
    beneficiaryRfc: m.beneficiaryRfc ?? null,
    chequeNum: m.chequeNum ?? null,
    businessSegmentId: m.businessSegmentId ?? null
  };
}

export function movementPaymentDetails(m: Record<string, unknown>) {
  const opt = (value: unknown) => value ? String(value) : null;
  return {
    paymentMethodSat: opt(m.payment_method_sat),
    bankCodeOri: opt(m.bank_code_ori),
    accountOri: opt(m.account_ori),
    bankCodeDest: opt(m.bank_code_dest),
    accountDest: opt(m.account_dest),
    beneficiaryName: opt(m.beneficiary_name),
    beneficiaryRfc: opt(m.beneficiary_rfc),
    chequeNum: opt(m.cheque_num),
    businessSegmentId: opt(m.business_segment_id)
  };
}
