import type { Account, AccountWithBalance } from '../types';
import { resolveFiscalAccount, type AutoPolizaMovementDraft } from './auto-poliza.engine';
import { toCents } from './invariants-and-math';
import { pushMov } from './tax-provision-lines';

function retainedIvaAccount(accounts: readonly Account[], requiredCents: number) {
  const account = resolveFiscalAccount(accounts, 'IVA_RETENIDO_PENDIENTE_ENTERO');
  const balance = (account as Partial<AccountWithBalance>).finalBalance;
  if (balance === undefined || !Number.isFinite(balance) || toCents(balance) < requiredCents)
    throw new Error('Saldo insuficiente en 119-01-002. Concilie el origen antes de provisionar.');
  return account;
}

/**
 * CR-01 (Art. 5-IV LIVA en M+1):
 * Abona el IVA retenido de la aplicación aprobada contra la cuenta `119-01-002`
 * Requiere saldo suficiente en la cuenta exclusiva.
 */
export function creditIva119RetenidoAccount(
  movements: AutoPolizaMovementDraft[],
  accounts: readonly (Account | AccountWithBalance)[],
  ivaRetEnteradoAntCents: number,
  referencia: string
): number {
  if (ivaRetEnteradoAntCents <= 0) return 0;

  const acc119 = retainedIvaAccount(accounts, ivaRetEnteradoAntCents);
  if (ivaRetEnteradoAntCents > 0) {
    pushMov(movements, acc119, referencia,
      'Acreditamiento de IVA retenido con aplicación aprobada (Art. 5-IV LIVA)', 0, ivaRetEnteradoAntCents);
  }
  return ivaRetEnteradoAntCents;
}

/**
 * AL-06 (Art. 5-IV y 5-V LIVA en M+1):
 * Abona la porción no acreditable del IVA retenido validado contra `119-01-002`
 * con saldo comprobado tras el acreditamiento del mes con cargo a `601-01-012`.
 */
export function appendIva119NoAcreditableMovements(
  movements: AutoPolizaMovementDraft[],
  accounts: readonly (Account | AccountWithBalance)[],
  ivaRetEnteradoNoAcredCents: number,
  alreadyCredited119Cents: number,
  referencia: string
): number {
  if (ivaRetEnteradoNoAcredCents <= 0) return 0;

  const acc119 = retainedIvaAccount(accounts, ivaRetEnteradoNoAcredCents + alreadyCredited119Cents);
  const accGastoIvaNoAcred = accounts.find(a => a.isAffectable && a.type === 'GASTOS'
    && /iva\s*no\s*acreditable/i.test(a.name) && a.satGroupCode === '601.84');
  if (!accGastoIvaNoAcred) throw new Error('Verifique la cuenta de IVA no acreditable 601-01-012 antes de provisionar.');

  pushMov(movements, acc119, referencia,
    'Cancelación de IVA retenido validado no acreditable según dictamen', 0, ivaRetEnteradoNoAcredCents);
  pushMov(movements, accGastoIvaNoAcred, referencia,
    'IVA retenido validado no acreditable según dictamen', ivaRetEnteradoNoAcredCents, 0);
  return ivaRetEnteradoNoAcredCents;
}
