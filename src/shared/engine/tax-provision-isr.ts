import type { Account, AccountWithBalance } from '../types';
import { pushMov } from './tax-provision-lines';
import { resolveFiscalAccount, type AutoPolizaMovementDraft } from './auto-poliza.engine';
import { pushTaxPayable, computeTaxPayable } from './tax-provision-helpers';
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
    const payable = computeTaxPayable(isrNetoCents, applyArt20);
    const ref = `ISR-M${periodo}`;
    pushMov(movements, accGastoFiscal, ref,
      `Provisión de Pago Provisional de ISR (No Deducible Art. 28 LISR) ${periodo}/${ejercicio}`, isrGastoCents, 0);

    const bankAppliedCents = Math.min(isrRetAplicadoMesCents, Math.max(0, isrRetBancosAplicadoMesCents));
    const clientAppliedCents = isrRetAplicadoMesCents - bankAppliedCents;
    if (bankAppliedCents > 0) {
      const bank = accounts.find(a => a.isAffectable && a.code === '113-02-002')
        ?? resolveFiscalAccount(accounts, 'ISR_ACREDITABLE_RETENIDO');
      pushMov(movements, bank, ref,
        `Acreditamiento de ISR Retenido por Bancos (Art. 54 LISR) contra ISR (${periodo}/${ejercicio})`, 0, bankAppliedCents);
    }
    if (clientAppliedCents > 0) {
      pushMov(movements, resolveFiscalAccount(accounts, 'ISR_ACREDITABLE_RETENIDO'), ref,
        `Acreditamiento de ISR Retenido por Clientes contra ISR (${periodo}/${ejercicio})`, 0, clientAppliedCents);
    }
    pushTaxPayable(movements, accounts, accIsrPorPagar, payable, 'ISR', ref,
      `ISR Provisional por pagar SAT Día 17 (${periodo}/${ejercicio})`);
  }
}
