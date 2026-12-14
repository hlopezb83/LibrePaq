import type { Account, AccountWithBalance } from '../types';
import { assertAccountingInvariant, fromCents } from './invariants-and-math';
import { resolveFiscalAccount, type AutoPolizaMovementDraft } from './auto-poliza.engine';
import { roundArt20Cff } from './sat-dyp-formatter';
import { prepareProvision } from './tax-provision-context';

export function appendIsrProvision(
  provision: ReturnType<typeof prepareProvision>, accounts: readonly (Account | AccountWithBalance)[],
  periodo: number, ejercicio: number, movements: AutoPolizaMovementDraft[]
): void {
  const {
    isrNetoCents, isrRetAplicadoMesCents, isrGastoCents, isrRetBancosAplicadoMesCents,
    accGastoFiscal, accIsrPorPagar, applyArt20
  } = provision;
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
}
