import type { Account, AccountWithBalance, FiscalWorkpaperResponse } from '../types';
import { assertAccountingInvariant, fromCents, toCents } from './invariants-and-math';
import { resolveFiscalAccount, type AutoPolizaMovementDraft } from './auto-poliza.engine';
import { appendIva119NoAcreditableMovements, creditIva119RetenidoAccount } from './tax-provision-iva119.helper';
import { appendIvaNoAcreditableMovements, buildExchangeFluctuationMovements, credit118Subaccounts, push208Subaccounts, pushRoundedIvaPayable } from './tax-provision-helpers';
import { type TaxProvisionOptions, prepareProvision } from './tax-provision-context';
export { type TaxProvisionOptions } from './tax-provision-context';
import { appendIsrProvision } from './tax-provision-isr';

export { buildExchangeFluctuationMovements };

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
    ivaRetFavorCents, ivaCobradoCents, ivaPagadoCents, ivaRetEnteradoAntCents,
    ivaRetEnteradoNoAcredCents, ivaPagadoMesBaseCents, ivaCobradoAccounts, accIvaCobrado,
    accIvaPagado, accIvaPorPagar, accIvaFavor, max113FavorCents, enforce118Cap, slots118,
    total118BookCents, effIvaNoAcredCents, applyArt20
  } = provision;
  // 2. Liquidación y cancelación mensual de IVA Trasladado Cobrado y Acreditable Pagado
  if (ivaCobradoCents > 0 || ivaPagadoCents > 0 || effIvaNoAcredCents > 0 || ivaRetEnteradoNoAcredCents > 0) {
    let credited119Cents: number;
    if (ivaCobradoCents >= ivaPagadoCents) {
      push208Subaccounts(movements, ivaCobradoAccounts, accIvaCobrado, ivaCobradoCents, `IVA-M${periodo}`);
      const credited118Cents =
        ivaPagadoMesBaseCents > 0
          ? credit118Subaccounts(
              movements,
              slots118,
              accIvaPagado,
              ivaPagadoMesBaseCents,
              enforce118Cap,
              `IVA-M${periodo}`,
              'Acreditamiento de IVA Pagado del periodo'
            )
          : 0;
      credited119Cents = creditIva119RetenidoAccount(
        movements,
        accounts,
        ivaRetEnteradoAntCents,
        `IVA-M${periodo}`
      );
      const creditedIvaCents = credited118Cents + credited119Cents;
      const ivaPorPagarCents = ivaCobradoCents - creditedIvaCents;
      const retFavorCents = ivaRetFavorCents;
      const saldoFavorAntCents = toCents(wp.ivaDefinitivo.saldoFavorIvaAcreditable ?? 0);
      const retAplicadaCents = Math.min(ivaPorPagarCents, retFavorCents);
      const retFavorExcedenteCents = retFavorCents - retAplicadaCents;
      const remanente1Cents = ivaPorPagarCents - retAplicadaCents;
      const desiredSaldoFavorAplicadoCents = Math.min(remanente1Cents, saldoFavorAntCents);
      assertAccountingInvariant(
        desiredSaldoFavorAplicadoCents <= max113FavorCents,
        'INSUFFICIENT_IVA_FAVOR_BALANCE',
        `El saldo contable en ${accIvaFavor.code} ($${fromCents(max113FavorCents).toFixed(2)}) es insuficiente para acreditar $${fromCents(desiredSaldoFavorAplicadoCents).toFixed(2)} de IVA a favor.`
      );
      const saldoFavorAntAplicadoCents = desiredSaldoFavorAplicadoCents;
      const ivaNetoCents = remanente1Cents - saldoFavorAntAplicadoCents;

      if (retFavorCents > 0) {
        const accRetFavor = resolveFiscalAccount(accounts, 'IVA_ACREDITABLE_RETENIDO');
        movements.push({
          accountId: accRetFavor.id,
          accountCode: accRetFavor.code,
          accountName: accRetFavor.name,
          referencia: `IVA-M${periodo}`,
          concepto: 'Acreditamiento de IVA Retenido por Clientes',
          cargo: 0,
          abono: fromCents(retFavorCents)
        });
      }

      if (retFavorExcedenteCents > 0) {
        movements.push({
          accountId: accIvaFavor.id,
          accountCode: accIvaFavor.code,
          accountName: accIvaFavor.name,
          referencia: `IVA-M${periodo}`,
          concepto: `Remanente de IVA Saldo a Favor por Retenciones (${periodo}/${ejercicio})`,
          cargo: fromCents(retFavorExcedenteCents),
          abono: 0
        });
      }

      if (saldoFavorAntAplicadoCents > 0) {
        movements.push({
          accountId: accIvaFavor.id,
          accountCode: accIvaFavor.code,
          accountName: accIvaFavor.name,
          referencia: `IVA-M${periodo}`,
          concepto: 'Compensación de Saldo a Favor de IVA de meses anteriores',
          cargo: 0,
          abono: fromCents(saldoFavorAntAplicadoCents)
        });
      }

      pushRoundedIvaPayable(
        movements,
        accounts,
        accIvaPorPagar,
        ivaNetoCents,
        applyArt20,
        `IVA-M${periodo}`,
        `IVA Definitivo por pagar SAT Día 17 (${periodo}/${ejercicio})`
      );
    } else {
      push208Subaccounts(movements, ivaCobradoAccounts, accIvaCobrado, ivaCobradoCents, `IVA-M${periodo}`);
      const retFavorCents = ivaRetFavorCents;
      const credited118Cents =
        ivaPagadoMesBaseCents > 0
          ? credit118Subaccounts(
              movements,
              slots118,
              accIvaPagado,
              Math.min(ivaPagadoMesBaseCents, total118BookCents),
              enforce118Cap,
              `IVA-M${periodo}`,
              'Cancelación de IVA Acreditable Pagado contra Saldo a Favor'
            )
          : 0;
      credited119Cents = creditIva119RetenidoAccount(
        movements,
        accounts,
        ivaRetEnteradoAntCents,
        `IVA-M${periodo}`
      );
      const effectiveCreditedCents = credited118Cents + credited119Cents;
      const saldoFavorCents = Math.max(0, effectiveCreditedCents - ivaCobradoCents + retFavorCents);
      if (saldoFavorCents > 0) {
        movements.push({
          accountId: accIvaFavor.id,
          accountCode: accIvaFavor.code,
          accountName: accIvaFavor.name,
          referencia: `IVA-M${periodo}`,
          concepto: `Determinación de IVA Saldo a Favor del periodo (${periodo}/${ejercicio})`,
          cargo: fromCents(saldoFavorCents),
          abono: 0
        });
      }
      if (retFavorCents > 0) {
        const accRetFavor = resolveFiscalAccount(accounts, 'IVA_ACREDITABLE_RETENIDO');
        movements.push({
          accountId: accRetFavor.id,
          accountCode: accRetFavor.code,
          accountName: accRetFavor.name,
          referencia: `IVA-M${periodo}`,
          concepto: 'Cancelación de IVA Retenido por Clientes contra Saldo a Favor',
          cargo: 0,
          abono: fromCents(retFavorCents)
        });
      }
      const uncoveredIvaCents = Math.max(0, ivaCobradoCents - effectiveCreditedCents - retFavorCents);
      pushRoundedIvaPayable(
        movements,
        accounts,
        accIvaPorPagar,
        uncoveredIvaCents,
        applyArt20,
        `IVA-M${periodo}`,
        `IVA trasladado pendiente por diferencia en saldo de 118 (${periodo}/${ejercicio})`
      );
    }
    appendIvaNoAcreditableMovements(
      movements,
      accounts,
      slots118,
      accIvaPagado,
      enforce118Cap,
      effIvaNoAcredCents,
      periodo
    );
    appendIva119NoAcreditableMovements(movements, accounts, ivaRetEnteradoNoAcredCents, credited119Cents, `IVA-M${periodo}`);
  }

  assertAccountingInvariant(
    movements.length >= 2,
    'NO_TAXES_TO_PROVISION',
    'No existen movimientos contables suficientes para generar la póliza de provisión ISR/IVA.'
  );

  return movements;
}
