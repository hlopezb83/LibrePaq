import type { Account, AccountWithBalance } from '../types';
import { resolveFiscalAccount, type AutoPolizaMovementDraft } from './auto-poliza.engine';
import { fromCents, toCents } from './invariants-and-math';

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

  const acc119 = resolveFiscalAccount(accounts, 'IVA_RETENIDO_PENDIENTE_ENTERO');
  const balance = (acc119 as Partial<AccountWithBalance>).finalBalance;
  if (balance === undefined || !Number.isFinite(balance) || toCents(balance) < ivaRetEnteradoAntCents)
    throw new Error('Saldo insuficiente en 119-01-002. Concilie el origen antes de provisionar.');
  const creditedCents = ivaRetEnteradoAntCents;

  if (creditedCents > 0) {
    movements.push({
      accountId: acc119.id,
      accountCode: acc119.code,
      accountName: acc119.name,
      referencia,
      concepto: 'Acreditamiento de IVA retenido con aplicación aprobada (Art. 5-IV LIVA)',
      cargo: 0,
      abono: fromCents(creditedCents)
    });
  }
  return creditedCents;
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

  const acc119 = resolveFiscalAccount(accounts, 'IVA_RETENIDO_PENDIENTE_ENTERO');
  const balance = (acc119 as Partial<AccountWithBalance>).finalBalance;
  if (balance === undefined || !Number.isFinite(balance) || toCents(balance) < ivaRetEnteradoNoAcredCents + alreadyCredited119Cents)
    throw new Error('Saldo insuficiente en 119-01-002. Concilie el origen antes de provisionar.');
  const noAcredCents = ivaRetEnteradoNoAcredCents;

  const accGastoIvaNoAcred = accounts.find(a => a.isAffectable && a.type === 'GASTOS'
    && /iva\s*no\s*acreditable/i.test(a.name) && a.satGroupCode === '601.84');
  if (!accGastoIvaNoAcred) throw new Error('Verifique la cuenta de IVA no acreditable 601-01-012 antes de provisionar.');

  movements.push(
    {
      accountId: acc119.id,
      accountCode: acc119.code,
      accountName: acc119.name,
      referencia,
      concepto: 'Cancelación de IVA retenido validado no acreditable según dictamen',
      cargo: 0,
      abono: fromCents(noAcredCents)
    },
    {
      accountId: accGastoIvaNoAcred.id,
      accountCode: accGastoIvaNoAcred.code,
      accountName: accGastoIvaNoAcred.name,
      referencia,
      concepto: 'IVA retenido validado no acreditable según dictamen',
      cargo: fromCents(noAcredCents),
      abono: 0
    }
  );
  return noAcredCents;
}
