import type { Account, AccountWithBalance, FiscalWorkpaperResponse } from '../types';
import {
  assertAccountingInvariant,
  fromCents,
  toCents
} from './invariants-and-math';
import {
  resolveFiscalAccount,
  type AutoPolizaMovementDraft
} from './auto-poliza.engine';
import { roundArt20Cff } from './sat-dyp-formatter';
import { capIvaRetenidoFavorCents, computeIsrProvisionApplication } from './tax-provision-isr.helper';
import { appendIva119NoAcreditableMovements, creditIva119RetenidoAccount } from './tax-provision-iva119.helper';
import {
  appendIvaNoAcreditableMovements,
  buildExchangeFluctuationMovements,
  credit118Subaccounts,
  push208Subaccounts,
  pushRoundedIvaPayable,
  resolveIvaCobradoAccounts,
  resolveIvaPagadoAccounts,
  type Iva118SubaccountSlot
} from './tax-provision-helpers';

export { buildExchangeFluctuationMovements };

export interface TaxProvisionOptions {
  roundArt20Cff?: boolean;
  capIva118ToBookBalance?: boolean;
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
  const movements: AutoPolizaMovementDraft[] = [];

  // 1. Provisión de ISR Provisional (No deducible Art. 28 Fracc. I LISR / NIF D-4)
  if (isrGastoCents > 0) {
    const isrPayableCents = applyArt20 && isrNetoCents > 0 ? roundArt20Cff(isrNetoCents, { isCents: true }) * 100 : isrNetoCents;
    const isrRoundingDiff = isrPayableCents - isrNetoCents;
    assertAccountingInvariant(Math.abs(isrRoundingDiff) <= 50, 'ART20_ROUNDING_EXCEEDED', 'Ajuste por redondeo Art. 20 CFF fuera de rango ±$0.50.');

    movements.push({
      accountId: accGastoFiscal.id,
      accountCode: accGastoFiscal.code,
      accountName: accGastoFiscal.name,
      referencia: `ISR-M${periodo}`,
      concepto: `Provisión de Pago Provisional de ISR (No Deducible Art. 28 LISR) ${periodo}/${ejercicio}`,
      cargo: fromCents(isrGastoCents),
      abono: 0
    });
    if (isrRetAplicadoMesCents > 0) {
      const bankAppliedCents = Math.min(isrRetAplicadoMesCents, Math.max(0, isrRetBancosAplicadoMesCents));
      const clientAppliedCents = isrRetAplicadoMesCents - bankAppliedCents;
      if (bankAppliedCents > 0) {
        const accIsrRetBancos =
          accounts.find((a) => a.isAffectable && a.code === '113-02-002') ??
          resolveFiscalAccount(accounts, 'ISR_ACREDITABLE_RETENIDO');
        movements.push({
          accountId: accIsrRetBancos.id,
          accountCode: accIsrRetBancos.code,
          accountName: accIsrRetBancos.name,
          referencia: `ISR-M${periodo}`,
          concepto: `Acreditamiento de ISR Retenido por Bancos (Art. 54 LISR) contra ISR (${periodo}/${ejercicio})`,
          cargo: 0,
          abono: fromCents(bankAppliedCents)
        });
      }
      if (clientAppliedCents > 0) {
        const accIsrRetFavor = resolveFiscalAccount(accounts, 'ISR_ACREDITABLE_RETENIDO');
        movements.push({
          accountId: accIsrRetFavor.id,
          accountCode: accIsrRetFavor.code,
          accountName: accIsrRetFavor.name,
          referencia: `ISR-M${periodo}`,
          concepto: `Acreditamiento de ISR Retenido por Clientes contra ISR (${periodo}/${ejercicio})`,
          cargo: 0,
          abono: fromCents(clientAppliedCents)
        });
      }
    }
    if (isrPayableCents > 0) {
      movements.push({
        accountId: accIsrPorPagar.id,
        accountCode: accIsrPorPagar.code,
        accountName: accIsrPorPagar.name,
        referencia: `ISR-M${periodo}`,
        concepto: `ISR Provisional por pagar SAT Día 17 (${periodo}/${ejercicio})`,
        cargo: 0,
        abono: fromCents(isrPayableCents)
      });
    }
    if (isrRoundingDiff !== 0) {
      const accRound = resolveFiscalAccount(accounts, 'GASTO_NO_DEDUCIBLE');
      movements.push({
        accountId: accRound.id,
        accountCode: accRound.code,
        accountName: accRound.name,
        referencia: `ISR-M${periodo}`,
        concepto: 'Ajuste por redondeo fiscal Art. 20 CFF (ISR)',
        cargo: isrRoundingDiff > 0 ? fromCents(isrRoundingDiff) : 0,
        abono: isrRoundingDiff < 0 ? fromCents(Math.abs(isrRoundingDiff)) : 0
      });
    }
  }

  // 2. Liquidación y cancelación mensual de IVA Trasladado Cobrado y Acreditable Pagado
  if (ivaCobradoCents > 0 || ivaPagadoCents > 0 || effIvaNoAcredCents > 0 || ivaRetEnteradoNoAcredCents > 0) {
    let credited119Cents = 0;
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
