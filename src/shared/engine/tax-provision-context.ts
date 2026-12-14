import type { Account, AccountWithBalance, FiscalWorkpaperResponse } from '../types';
import { assertAccountingInvariant, toCents } from './invariants-and-math';
import { resolveFiscalAccount } from './auto-poliza.engine';
import { capIvaRetenidoFavorCents, computeIsrProvisionApplication } from './tax-provision-isr.helper';
import { resolveIvaCobradoAccounts, resolveIvaPagadoAccounts, type Iva118SubaccountSlot } from './tax-provision-helpers';

export interface TaxProvisionOptions {
  roundArt20Cff?: boolean;
  capIva118ToBookBalance?: boolean;
}

export function prepareProvision(
  wp: FiscalWorkpaperResponse, accounts: readonly (Account | AccountWithBalance)[], options?: TaxProvisionOptions
) {
  const { isrNetoCents, isrRetAplicadoMesCents, isrGastoCents, isrRetBancosAplicadoMesCents } =
    computeIsrProvisionApplication(wp, accounts);
  const ivaRetFavorCents = capIvaRetenidoFavorCents(toCents(wp.ivaDefinitivo.ivaRetenidoAcreditable ?? 0), accounts);

  const ivaCobradoCents = toCents(wp.ivaDefinitivo.ivaTrasladadoCobrado);
  const ivaPagadoCents = toCents(wp.ivaDefinitivo.ivaAcreditablePagado);
  const ivaRetEnteradoAntCents = Math.max(0, toCents(wp.ivaDefinitivo.ivaRetenidoEnteradoMesAnterior ?? 0));
  const ivaRetEnteradoNoAcredCents = Math.max(0, toCents(wp.ivaDefinitivo.ivaRetenidoEnteradoNoAcreditable ?? 0));
  const ivaPagadoMesBaseCents = Math.max(0, ivaPagadoCents - ivaRetEnteradoAntCents);
  const ivaSinProrrateoCents = wp.ivaBreakdown
    ? toCents(wp.ivaBreakdown.ivaAcreditableSinProrrateo)
    : ivaPagadoMesBaseCents;
  const art5Exento = wp.art5IvaBreakdown?.ivaExentoNoAcreditable ?? 0;
  const ivaExentoNoAcreditableCents = toCents(art5Exento);
  const ivaNoAcreditableCents =
    Math.max(0, ivaSinProrrateoCents - ivaPagadoMesBaseCents) + ivaExentoNoAcreditableCents;

  assertAccountingInvariant(
    isrGastoCents > 0 || ivaCobradoCents > 0 || ivaPagadoCents > 0 || ivaNoAcreditableCents > 0 || ivaRetEnteradoNoAcredCents > 0,
    'NO_TAXES_TO_PROVISION',
    'No existen importes de ISR Provisional ni de IVA por provisionar en este periodo.'
  );

  const accGastoFiscal = resolveFiscalAccount(accounts, 'GASTO_IMPUESTO_UTILIDAD');
  const accIsrPorPagar = resolveFiscalAccount(accounts, 'PROVISION_ISR_POR_PAGAR');
  const ivaCobradoAccounts = resolveIvaCobradoAccounts(accounts);
  const accIvaCobrado = ivaCobradoAccounts[0] ?? resolveFiscalAccount(accounts, 'IVA_TRASLADADO_COBRADO');
  const ivaPagadoAccounts = resolveIvaPagadoAccounts(accounts);
  const accIvaPagado = ivaPagadoAccounts[0] ?? resolveFiscalAccount(accounts, 'IVA_ACREDITABLE_PAGADO');
  const accIvaPorPagar = resolveFiscalAccount(accounts, 'PROVISION_IVA_POR_PAGAR');
  const accIvaFavor = resolveFiscalAccount(accounts, 'IVA_A_FAVOR');
  const accIvaFavorBal = accIvaFavor as Account & Partial<AccountWithBalance>;
  const max113FavorCents =
    typeof accIvaFavorBal.finalBalance === 'number'
      ? Math.max(0, toCents(accIvaFavorBal.finalBalance))
      : Number.MAX_SAFE_INTEGER;

  const has118Activity = ivaPagadoAccounts.some((a) => {
    const b = a as Account & Partial<AccountWithBalance>;
    return (
      typeof b.finalBalance === 'number' &&
      (b.finalBalance > 0 || (b.periodCharges ?? 0) > 0 || (b.periodCredits ?? 0) > 0)
    );
  });
  const enforce118Cap = Boolean(options?.capIva118ToBookBalance) || has118Activity;
  const slots118: Iva118SubaccountSlot[] = ivaPagadoAccounts.map((a) => {
    const b = a as Account & Partial<AccountWithBalance>;
    return {
      account: a,
      remainingCents: enforce118Cap ? Math.max(0, toCents(b.finalBalance ?? 0)) : Number.MAX_SAFE_INTEGER
    };
  });
  const total118BookCents = enforce118Cap
    ? slots118.reduce((sum, s) => sum + s.remainingCents, 0)
    : Number.MAX_SAFE_INTEGER;
  const isPm601 =
    !wp.isrProvisional.esResico &&
    wp.company.rfc.trim().length !== 13 &&
    wp.company.regimenFiscal.slice(0, 3) === '601';
  const usedBookFallback =
    isPm601 &&
    enforce118Cap &&
    (wp.ivaBreakdown?.prorationFactor ?? 1) < 1 &&
    (ivaSinProrrateoCents === 0 || (total118BookCents >= ivaPagadoMesBaseCents && ivaSinProrrateoCents < ivaPagadoMesBaseCents));
  const effIvaNoAcredCents = usedBookFallback
    ? Math.max(0, total118BookCents - ivaPagadoMesBaseCents)
    : ivaNoAcreditableCents;
  const applyArt20 = Boolean(options?.roundArt20Cff);
  return {
    isrNetoCents, isrRetAplicadoMesCents, isrGastoCents, isrRetBancosAplicadoMesCents,
    ivaRetFavorCents, ivaCobradoCents, ivaPagadoCents, ivaRetEnteradoAntCents,
    ivaRetEnteradoNoAcredCents, ivaPagadoMesBaseCents, accGastoFiscal, accIsrPorPagar,
    ivaCobradoAccounts, accIvaCobrado, accIvaPagado, accIvaPorPagar, accIvaFavor, max113FavorCents,
    enforce118Cap, slots118, total118BookCents, effIvaNoAcredCents, applyArt20
  };
}
