import type { Account, AccountWithBalance, FiscalWorkpaperResponse } from '../types';
import { isBankIsrRetentionAccount, isPendingCollection113Account } from './annual-tax-inflation.helper';
import { toCents } from './invariants-and-math';

type AccountLike = Account | AccountWithBalance;
type BalanceLike = Account & Partial<AccountWithBalance>;

function hasBookActivity(acc: BalanceLike | null | undefined): acc is BalanceLike & { finalBalance: number } {
  return (
    acc !== null &&
    acc !== undefined &&
    typeof acc.finalBalance === 'number' &&
    (acc.finalBalance > 0 || (acc.periodCharges ?? 0) > 0 || (acc.periodCredits ?? 0) > 0)
  );
}

export interface IsrProvisionApplication {
  isrNetoCents: number;
  isrRetAplicadoMesCents: number;
  isrGastoCents: number;
  alreadyAccredited113Cents: number;
  isrRetBancosAplicadoMesCents: number;
}

/**
 * Determina el ISR retenido (`113-02-001`) a acreditar en la póliza de provisión del mes.
 *
 * En regímenes acumulativos (PM 601, PM RESICO, PF 612 — todo excepto RESICO PF de RFC 13),
 * `isrRetenidoPeriodo` es acumulado YTD y `pagosProvisionalesPrevios` solo arrastra efectivo pagado.
 * Por ello se descuenta lo ya acreditado contablemente en meses previos:
 * `alreadyAccredited = max(0, isrRetFavorYTD − saldo113)` (saldo inicial huérfano ⇒ 0),
 * evitando re-acreditar retenciones y sobregastar `801-01-001` (Ronda 16 · P0-06).
 */
export function computeIsrProvisionApplication(
  wp: FiscalWorkpaperResponse,
  accounts: readonly AccountLike[]
): IsrProvisionApplication {
  const isrNetoCents = toCents(wp.isrProvisional.isrNetoAPagar);
  const isrCausadoCents = toCents(wp.isrProvisional.isrCausado);
  const pagosPreviosCents = toCents(wp.isrProvisional.pagosProvisionalesPrevios);
  const isrRetFavorCents = toCents(wp.isrProvisional.isrRetenidoPeriodo);
  const isrRetMesRawCents = toCents(
    wp.isrProvisional.isrRetenidoMesActual ?? wp.isrProvisional.isrRetenidoPeriodo
  );
  const accs113 = accounts.filter(
    (a) =>
      a.isAffectable &&
      !isPendingCollection113Account(a) &&
      (a.code === '113-02-001' || a.satGroupCode === '113.02' || isBankIsrRetentionAccount(a))
  ) as BalanceLike[];
  const active113 = accs113.filter(hasBookActivity);
  const has113Activity = active113.length > 0;
  const remaining113Cents = has113Activity
    ? active113.reduce((sum, a) => sum + Math.max(0, toCents(a.finalBalance)), 0)
    : Number.MAX_SAFE_INTEGER;
  const remainingBank113Cents = active113
    .filter((a) => isBankIsrRetentionAccount(a))
    .reduce((sum, a) => sum + Math.max(0, toCents(a.finalBalance)), 0);
  const isResicoPf = wp.isrProvisional.esResico && wp.company.rfc.trim().length === 13;
  const isCumulative = !isResicoPf;
  const alreadyAccredited113Cents =
    has113Activity && isCumulative ? Math.max(0, isrRetFavorCents - remaining113Cents) : 0;

  const isrAntesRetCents =
    isrCausadoCents > 0
      ? Math.max(0, isrCausadoCents - pagosPreviosCents - alreadyAccredited113Cents)
      : isrNetoCents + Math.max(0, isrRetFavorCents - alreadyAccredited113Cents);
  const targetRetCents = has113Activity
    ? Math.max(0, isrRetFavorCents - alreadyAccredited113Cents)
    : isrRetMesRawCents;
  const isrRetAplicadoMesCents =
    targetRetCents > 0 ? Math.min(isrAntesRetCents, targetRetCents, remaining113Cents) : 0;
  const isrRetBancosAplicadoMesCents = Math.min(isrRetAplicadoMesCents, remainingBank113Cents);
  return {
    isrNetoCents,
    isrRetAplicadoMesCents,
    isrGastoCents: isrNetoCents + isrRetAplicadoMesCents,
    alreadyAccredited113Cents,
    isrRetBancosAplicadoMesCents
  };
}

/**
 * Topa el abono a `113-01-002` (IVA retenido a favor) al saldo contable disponible cuando la
 * cuenta tiene actividad en libros, evitando dejarla con saldo acreedor (Ronda 16 · P2-01).
 */
export function capIvaRetenidoFavorCents(
  rawRetFavorCents: number,
  accounts: readonly AccountLike[]
): number {
  const safeRaw = Math.max(0, rawRetFavorCents);
  if (safeRaw === 0) return 0;
  const acc = (accounts.find((a) => a.isAffectable && a.code === '113-01-002') as BalanceLike | undefined) ?? null;
  if (!hasBookActivity(acc)) return safeRaw;
  return Math.min(safeRaw, Math.max(0, toCents(acc.finalBalance)));
}
