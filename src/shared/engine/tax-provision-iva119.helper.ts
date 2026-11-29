import type { Account, AccountWithBalance } from '../types';
import { resolveFiscalAccount, type AutoPolizaMovementDraft } from './auto-poliza.engine';
import { fromCents, toCents } from './invariants-and-math';

/**
 * CR-01 (Art. 5-IV LIVA en M+1):
 * Abona el IVA retenido enterado en el mes anterior contra la cuenta `119-01-002`
 * (topado a su saldo contable cuando la cuenta tiene actividad en libros).
 */
export function creditIva119RetenidoAccount(
  movements: AutoPolizaMovementDraft[],
  accounts: readonly (Account | AccountWithBalance)[],
  ivaRetEnteradoAntCents: number,
  referencia: string
): number {
  if (ivaRetEnteradoAntCents <= 0) return 0;

  const acc119 =
    accounts.find((a) => a.isAffectable && a.code === '119-01-002') ??
    resolveFiscalAccount(accounts, 'IVA_RETENIDO_PENDIENTE_ENTERO');
  const bal = acc119 as Account & Partial<AccountWithBalance>;
  const hasBookActivity =
    typeof bal.finalBalance === 'number' &&
    (bal.finalBalance > 0 || (bal.periodCharges ?? 0) > 0 || (bal.periodCredits ?? 0) > 0);
  const creditedCents = hasBookActivity
    ? Math.min(ivaRetEnteradoAntCents, Math.max(0, toCents(bal.finalBalance ?? 0)))
    : ivaRetEnteradoAntCents;

  if (creditedCents > 0) {
    movements.push({
      accountId: acc119.id,
      accountCode: acc119.code,
      accountName: acc119.name,
      referencia,
      concepto: 'Acreditamiento de IVA Retenido Enterado en el mes anterior (Art. 5-IV LIVA)',
      cargo: 0,
      abono: fromCents(creditedCents)
    });
  }
  return creditedCents;
}

/**
 * AL-06 (Art. 5-IV y 5-V LIVA en M+1):
 * Abona la porción no acreditable del IVA retenido enterado en M-1 contra `119-01-002`
 * (topado al remanente en libros tras el acreditamiento del mes) con cargo a `601-01-012`.
 */
export function appendIva119NoAcreditableMovements(
  movements: AutoPolizaMovementDraft[],
  accounts: readonly (Account | AccountWithBalance)[],
  ivaRetEnteradoNoAcredCents: number,
  alreadyCredited119Cents: number,
  referencia: string
): number {
  if (ivaRetEnteradoNoAcredCents <= 0) return 0;

  const acc119 =
    accounts.find((a) => a.isAffectable && a.code === '119-01-002') ??
    resolveFiscalAccount(accounts, 'IVA_RETENIDO_PENDIENTE_ENTERO');
  const bal = acc119 as Account & Partial<AccountWithBalance>;
  const hasBookActivity =
    typeof bal.finalBalance === 'number' &&
    (bal.finalBalance > 0 || (bal.periodCharges ?? 0) > 0 || (bal.periodCredits ?? 0) > 0);
  const remaining119Cents = hasBookActivity
    ? Math.max(0, toCents(bal.finalBalance ?? 0) - Math.max(0, alreadyCredited119Cents))
    : ivaRetEnteradoNoAcredCents;
  const noAcredCents = Math.min(ivaRetEnteradoNoAcredCents, remaining119Cents);
  if (noAcredCents <= 0) return 0;

  const accGastoIvaNoAcred =
    accounts.find((a) => a.isAffectable && a.code === '601-01-012') ??
    accounts.find((a) => a.isAffectable && /iva\s*no\s*acreditable/i.test(a.name)) ??
    accounts.find((a) => a.isAffectable && a.satGroupCode === '601.56') ??
    resolveFiscalAccount(accounts, 'HONORARIOS_SERVICIOS');

  movements.push(
    {
      accountId: acc119.id,
      accountCode: acc119.code,
      accountName: acc119.name,
      referencia,
      concepto: 'Cancelación de IVA retenido enterado M-1 no acreditable por prorrateo Art. 5 LIVA',
      cargo: 0,
      abono: fromCents(noAcredCents)
    },
    {
      accountId: accGastoIvaNoAcred.id,
      accountCode: accGastoIvaNoAcred.code,
      accountName: accGastoIvaNoAcred.name,
      referencia,
      concepto: 'IVA retenido enterado M-1 no acreditable por prorrateo Art. 5 LIVA (Gasto deducible Art. 28 LISR)',
      cargo: fromCents(noAcredCents),
      abono: 0
    }
  );
  return noAcredCents;
}
