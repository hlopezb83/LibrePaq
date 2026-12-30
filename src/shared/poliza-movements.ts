import { fromCents, sumCents, toCents } from './engine/invariants-and-math';

export interface PolizaMovementWriteInput {
  accountId: string;
  referencia?: string;
  concepto?: string;
  cargo: number;
  abono: number;
  cargoMe?: number | null;
  abonoMe?: number | null;
  tipoCambio?: number | null;
  cfdiUuid?: string | null;
  paymentMethodSat?: string | null;
  bankCodeOri?: string | null;
  accountOri?: string | null;
  bankCodeDest?: string | null;
  accountDest?: string | null;
  beneficiaryName?: string | null;
  beneficiaryRfc?: string | null;
  chequeNum?: string | null;
  businessSegmentId?: string | null;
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

export function polizaTotals(movements: ReadonlyArray<{ cargo: number; abono: number }>) {
  const charges = sumCents(movements.map(m => m.cargo));
  const credits = sumCents(movements.map(m => m.abono));
  return {
    totalCargos: fromCents(charges),
    totalAbonos: fromCents(credits),
    isBalanced: charges === credits && charges > 0
  };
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
