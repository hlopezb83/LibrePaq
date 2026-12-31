import type { Account, AccountWithBalance, FiscalWorkpaperResponse } from '../types';
import { assertAccountingInvariant, fromCents, toCents } from './invariants-and-math';
import { resolveFiscalAccount, type AutoPolizaMovementDraft } from './auto-poliza.engine';
import { appendIva119NoAcreditableMovements, creditIva119RetenidoAccount } from './tax-provision-iva119.helper';
import { appendIvaNoAcreditableMovements, buildExchangeFluctuationMovements, credit118Subaccounts, push208Subaccounts, pushTaxPayable, computeTaxPayable } from './tax-provision-helpers';
import { type TaxProvisionOptions, prepareProvision } from './tax-provision-context';
export { type TaxProvisionOptions } from './tax-provision-context';
import { pushMov } from './tax-provision-lines';
import { appendIsrProvision } from './tax-provision-isr';

export { buildExchangeFluctuationMovements };

export interface ProvisionPlan {
  concept: string;
  movements: AutoPolizaMovementDraft[];
}

export function buildTaxProvisionPlan(
  wp: FiscalWorkpaperResponse, accounts: readonly Account[], ejercicio: number, periodo: number
): ProvisionPlan {
  return {
    movements: buildTaxProvisionMovements(wp, accounts, periodo, ejercicio, { roundArt20Cff: true }),
    concept: `Póliza de Provisión de Impuestos Federales ISR e IVA (${periodo}/${ejercicio})`
  };
}

/**
 * Motor Contable para Provisión Mensual de Impuestos Federales (ISR Día 17 e IVA Definitivo).
 * Cumple con Art. 28 Fracc. I LISR (ISR No Deducible), Art. 5-D LIVA y Art. 20 CFF (redondeo ±$0.50).
 */
export function buildTaxProvisionMovements(
  wp: FiscalWorkpaperResponse,
  accounts: readonly (Account | AccountWithBalance)[],
  periodo: number,
  ejercicio: number,
  options?: TaxProvisionOptions
): AutoPolizaMovementDraft[] {
  if (wp.ivaDefinitivo.ivaBrutoPorRevisar?.length)
    throw new Error('Hay IVA bruto en 118 con retención en 216. Concilie los CFDI señalados antes de provisionar.');
  const provision = prepareProvision(wp, accounts, options);
  const movements: AutoPolizaMovementDraft[] = [];

  appendIsrProvision(provision, accounts, periodo, ejercicio, movements);
  const {
    ivaRetFavorCents: retFavorCents, ivaCobradoCents, ivaPagadoCents, ivaRetEnteradoAntCents,
    ivaRetEnteradoNoAcredCents, ivaPagadoMesBaseCents, ivaCobradoAccounts, accIvaCobrado,
    accIvaPagado, accIvaPorPagar, accIvaFavor, max113FavorCents, enforce118Cap, slots118,
    total118BookCents, effIvaNoAcredCents, applyArt20
  } = provision;
  // 2. Liquidación y cancelación mensual de IVA Trasladado Cobrado y Acreditable Pagado
  if (ivaCobradoCents > 0 || ivaPagadoCents > 0 || effIvaNoAcredCents > 0 || ivaRetEnteradoNoAcredCents > 0) {
    const referencia = `IVA-M${periodo}`;
    const payable = ivaCobradoCents >= ivaPagadoCents;
    push208Subaccounts(movements, ivaCobradoAccounts, accIvaCobrado, ivaCobradoCents, referencia);
    const credited118Cents = ivaPagadoMesBaseCents > 0
      ? credit118Subaccounts(
          movements, slots118, accIvaPagado,
          payable ? ivaPagadoMesBaseCents : Math.min(ivaPagadoMesBaseCents, total118BookCents),
          enforce118Cap, referencia,
          payable ? 'Acreditamiento de IVA Pagado del periodo' : 'Cancelación de IVA Acreditable Pagado contra Saldo a Favor'
        )
      : 0;
    const credited119Cents = creditIva119RetenidoAccount(movements, accounts, ivaRetEnteradoAntCents, referencia);
    const creditedCents = credited118Cents + credited119Cents;
    const pendingCents = ivaCobradoCents - creditedCents;
    let ivaNetoCents: number;
    if (payable) {
      const saldoFavorAntCents = toCents(wp.ivaDefinitivo.saldoFavorIvaAcreditable ?? 0);
      const retAplicadaCents = Math.min(pendingCents, retFavorCents);
      const retFavorExcedenteCents = retFavorCents - retAplicadaCents;
      const remanenteCents = pendingCents - retAplicadaCents;
      const aplicadoCents = Math.min(remanenteCents, saldoFavorAntCents);
      assertAccountingInvariant(
        aplicadoCents <= max113FavorCents,
        'INSUFFICIENT_IVA_FAVOR_BALANCE',
        `El saldo contable en ${accIvaFavor.code} ($${fromCents(max113FavorCents).toFixed(2)}) es insuficiente para acreditar $${fromCents(aplicadoCents).toFixed(2)} de IVA a favor.`
      );
      ivaNetoCents = remanenteCents - aplicadoCents;
      if (retFavorCents > 0) {
        pushMov(movements, resolveFiscalAccount(accounts, 'IVA_ACREDITABLE_RETENIDO'), referencia,
          'Acreditamiento de IVA Retenido por Clientes', 0, retFavorCents);
      }
      if (retFavorExcedenteCents > 0) {
        pushMov(movements, accIvaFavor, referencia,
          `Remanente de IVA Saldo a Favor por Retenciones (${periodo}/${ejercicio})`, retFavorExcedenteCents, 0);
      }
      if (aplicadoCents > 0) {
        pushMov(movements, accIvaFavor, referencia, 'Compensación de Saldo a Favor de IVA de meses anteriores', 0, aplicadoCents);
      }
    } else {
      const saldoFavorCents = Math.max(0, creditedCents - ivaCobradoCents + retFavorCents);
      if (saldoFavorCents > 0) {
        pushMov(movements, accIvaFavor, referencia,
          `Determinación de IVA Saldo a Favor del periodo (${periodo}/${ejercicio})`, saldoFavorCents, 0);
      }
      if (retFavorCents > 0) {
        pushMov(movements, resolveFiscalAccount(accounts, 'IVA_ACREDITABLE_RETENIDO'), referencia,
          'Cancelación de IVA Retenido por Clientes contra Saldo a Favor', 0, retFavorCents);
      }
      ivaNetoCents = Math.max(0, pendingCents - retFavorCents);
    }
    pushTaxPayable(movements, accounts, accIvaPorPagar, computeTaxPayable(ivaNetoCents, applyArt20), 'IVA', referencia,
      payable ? `IVA Definitivo por pagar SAT Día 17 (${periodo}/${ejercicio})`
        : `IVA trasladado pendiente por diferencia en saldo de 118 (${periodo}/${ejercicio})`);
    appendIvaNoAcreditableMovements(movements, accounts, slots118, accIvaPagado, enforce118Cap, effIvaNoAcredCents, periodo);
    appendIva119NoAcreditableMovements(movements, accounts, ivaRetEnteradoNoAcredCents, credited119Cents, referencia);
  }

  assertAccountingInvariant(
    movements.length >= 2,
    'NO_TAXES_TO_PROVISION',
    'No existen movimientos contables suficientes para generar la póliza de provisión ISR/IVA.'
  );

  return movements;
}
