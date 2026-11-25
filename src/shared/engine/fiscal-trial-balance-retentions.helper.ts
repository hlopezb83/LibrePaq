import type { AccountWithBalance, Poliza } from '../types';
import { toCents } from './invariants-and-math';

const CANCEL_OR_NC_RE =
  /cancel|nota\s+de\s+cr[eé]dito|\bnc\b|devoluci[oó]n|reversi[oó]n|reclasific/i;
const SAT_PAYMENT_TEXT_RE =
  /\bsat\b|entero|pago\s+provisional|pago\s+de\s+impuestos|declaraci[oó]n|dyp|l[ií]nea\s+de\s+captura/i;
const PROVISION_OR_ACRED_113_RE =
  /provisi[oó]n|acreditamiento|compensaci[oó]n|entero|cierre/i;

/**
 * Calcula el neto por enterar de una subcuenta `216-*` en el periodo:
 * descuenta de `periodCharges` los cargos que liquidan `initialBalance` acreedor
 * o pólizas de pago al SAT, conservando reducciones por cancelaciones / NC.
 */
export function computeNet216AccountCents(
  a: AccountWithBalance,
  periodPolizas?: readonly Poliza[]
): number {
  const rawInit = toCents(a.initialBalanceComputed ?? a.initialBalance ?? 0);
  const initAcreedorCents = Math.max(0, a.nature === 'DEUDORA' ? -rawInit : rawInit);
  const rawChargesCents = Math.max(0, toCents(a.periodCharges));
  const rawCreditsCents = Math.max(0, toCents(a.periodCredits));

  let cancelCargoCents = 0;
  let satPayCargoCents = 0;

  if (periodPolizas && periodPolizas.length > 0) {
    for (const p of periodPolizas) {
      for (const m of p.movements) {
        if (m.accountId !== a.id && m.accountCode !== a.code) continue;
        const cargoCents = Math.max(0, toCents(m.cargo));
        if (cargoCents <= 0) continue;
        const text = `${p.concepto || ''} ${m.concepto || ''} ${m.referencia || ''}`;
        if (CANCEL_OR_NC_RE.test(text)) {
          cancelCargoCents += cargoCents;
          continue;
        }
        const hasCashCredit = p.movements.some(
          (om) =>
            om.abono > 0 &&
            (om.accountCode?.startsWith('101') ||
              om.accountCode?.startsWith('102') ||
              om.accountCode?.startsWith('103'))
        );
        if (p.tipo === 'EGRESO' || hasCashCredit || SAT_PAYMENT_TEXT_RE.test(text)) {
          satPayCargoCents += cargoCents;
        }
      }
    }
  }

  const nonCancelChargesCents = Math.max(0, rawChargesCents - cancelCargoCents);
  const discountCents = Math.min(nonCancelChargesCents, Math.max(satPayCargoCents, initAcreedorCents));
  const effectiveChargesCents = Math.max(0, rawChargesCents - discountCents);
  return Math.max(0, rawCreditsCents - effectiveChargesCents);
}

export interface Isr113MovementLike {
  cargo?: number | null;
  abono?: number | null;
  referencia?: string | null;
  concepto?: string | null;
}

export function isContaminated113Concept(concepto?: string | null): boolean {
  const lower = (concepto ?? '').toLowerCase();
  return lower.includes('subsidio al empleo') || lower.includes('impuesto local');
}

export function isProvisionOrAcred113Abono(
  referencia?: string | null,
  concepto?: string | null
): boolean {
  const refUpper = (referencia ?? '').trim().toUpperCase();
  if (/^ISR-M/i.test(refUpper)) return true;
  return PROVISION_OR_ACRED_113_RE.test((concepto ?? '').toLowerCase());
}

/**
 * Calcula el ISR retenido neto en `113-02-001` sumando cargos válidos
 * (excluyendo subsidio al empleo e impuesto local) y restando abonos por
 * Notas de Crédito / cancelaciones emitidas (distintos a provisión/acreditamiento ISR).
 */
export function computeNet113RetainedIsrCents(
  movs: ReadonlyArray<Isr113MovementLike>
): number {
  let netCents = 0;
  for (const m of movs) {
    if (isContaminated113Concept(m.concepto)) continue;
    netCents += Math.max(0, toCents(m.cargo ?? 0));
    const abonoCents = Math.max(0, toCents(m.abono ?? 0));
    if (abonoCents > 0 && !isProvisionOrAcred113Abono(m.referencia, m.concepto)) {
      netCents -= abonoCents;
    }
  }
  return Math.max(0, netCents);
}

/**
 * Abonos de periodo en `113-01-002` (IVA retenido a favor) que NO son provisión/acreditamiento
 * (cancelaciones / NC emitidas): se restan de `periodCharges` para depurar `tbIvaFavor` (Ronda 16 · P2-01).
 */
export function extractIvaFavorPeriodDeductionsCents(
  accIvaFavor: AccountWithBalance | undefined,
  periodPolizas?: readonly Poliza[]
): number {
  if (!accIvaFavor || !periodPolizas || periodPolizas.length === 0) return 0;
  let deductionCents = 0;
  for (const p of periodPolizas) {
    for (const m of p.movements) {
      if (m.accountId !== accIvaFavor.id && m.accountCode !== accIvaFavor.code) continue;
      const abonoCents = Math.max(0, toCents(m.abono));
      if (abonoCents > 0 && !isProvisionOrAcred113Abono(m.referencia, m.concepto)) {
        deductionCents += abonoCents;
      }
    }
  }
  return deductionCents;
}

/**
 * Extrae del periodo los cargos contaminados (subsidio/local) y abonos por NC
 * emitidas sobre `113-02-001` para depurar `periodCharges` en la balanza del mes.
 */
export function extract113PeriodDeductionsCents(
  accIsrFavor: AccountWithBalance | undefined,
  periodPolizas?: readonly Poliza[]
): number {
  if (!accIsrFavor || !periodPolizas || periodPolizas.length === 0) return 0;
  let deductionCents = 0;
  for (const p of periodPolizas) {
    for (const m of p.movements) {
      if (m.accountId !== accIsrFavor.id && m.accountCode !== accIsrFavor.code) continue;
      if (isContaminated113Concept(m.concepto)) {
        deductionCents += Math.max(0, toCents(m.cargo));
        continue;
      }
      const abonoCents = Math.max(0, toCents(m.abono));
      if (abonoCents > 0 && !isProvisionOrAcred113Abono(m.referencia, m.concepto)) {
        deductionCents += abonoCents;
      }
    }
  }
  return deductionCents;
}
