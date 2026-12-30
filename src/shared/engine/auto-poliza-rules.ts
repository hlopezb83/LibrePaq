import type { Account, CfdiDocument, PolizaType } from '../types';
import type { AutoPolizaMovementDraft, AutoPolizaOverrides } from './auto-poliza-types';
import { inferExpenseAccountForCfdi, resolveFiscalAccount } from './auto-poliza-account-resolver';
import { appendDeferredIvaRetenidoMovements, appendRecibidoDeductibleMovements } from './auto-poliza-deductible';
import { extractCfdiRuleContext, resolveLocalTaxLiabilityAccount } from './auto-poliza-helpers';
import { makeDraft } from './auto-poliza-movement';
import {
  resolvePendingIsrRetentionAccount,
  resolvePendingIvaRetentionAccount,
  resolveRecibidoIsrRetentionAccount
} from './rep-accounting-lines';
export { buildCreditNoteEgresoMovements } from './credit-note-movements';
import { appendSplitIncomeMovements, appendSplitEmitidaIvaMovements } from './split-income-tax-lines';

export { buildPaymentRepMovements } from './auto-poliza-rep-helpers';
export { buildPayrollNominaMovements } from './auto-poliza-nomina';

export function buildStandardIngresoMovements(
  cfdi: CfdiDocument,
  accounts: readonly Account[],
  overrides?: AutoPolizaOverrides
): { polizaType: PolizaType; polizaConcept: string; movements: AutoPolizaMovementDraft[] } {
  const {
    esRecibido, esPagado, ref, ivaCents, isrRetCents, ivaRetCents, totalCents,
    localRetenidoCents, iepsCents, localTrasladadoCents,
    effectiveSubtotalCents, emitidaSubtotalCents, opOverride, counterOverride
  } = extractCfdiRuleContext(cfdi, overrides);
  const movements: AutoPolizaMovementDraft[] = [];

  if (esRecibido) {
    const accGasto = inferExpenseAccountForCfdi(cfdi, accounts, opOverride);
    const accContrapartida = resolveFiscalAccount(
      accounts,
      esPagado ? 'BANCO_PRINCIPAL' : 'PROVEEDORES_NACIONALES',
      counterOverride
    );
    const accIva = esPagado
      ? resolveFiscalAccount(accounts, 'IVA_ACREDITABLE_PAGADO')
      : resolveFiscalAccount(accounts, 'IVA_PENDIENTE_PAGO');

    if (ivaRetCents > ivaCents) throw new Error('La retención supera el IVA trasladado. Revise el CFDI.');
    const ivaPendEnteroCents = esPagado && ivaRetCents > 0 ? Math.min(ivaCents, ivaRetCents) : 0;
    appendRecibidoDeductibleMovements({
      movements,
      accounts,
      accGasto,
      accIva,
      ref,
      conceptoPrincipal: cfdi.conceptoPrincipal,
      subtotalCents: effectiveSubtotalCents,
      ivaCents: Math.max(0, ivaCents - ivaPendEnteroCents),
      deductiblePct: overrides?.deductiblePct
    });
    if (ivaPendEnteroCents > 0) {
      appendDeferredIvaRetenidoMovements({
        movements, accounts, accIvaRetPend: resolveFiscalAccount(accounts, 'IVA_RETENIDO_PENDIENTE_ENTERO'),
        ref, ivaRetPendCents: ivaPendEnteroCents, ivaGrossCents: ivaCents, deductiblePct: overrides?.deductiblePct
      });
    }
    if (isrRetCents > 0) {
      const accIsrRet = esPagado
        ? resolveRecibidoIsrRetentionAccount(cfdi, accounts)
        : resolvePendingIsrRetentionAccount(cfdi, accounts);
      movements.push(makeDraft(accIsrRet, ref, 0, isrRetCents, `Retención ISR ${ref} (${cfdi.emisorRfc})`));
    }
    if (ivaRetCents > 0) {
      const accIvaRet = esPagado
        ? resolveFiscalAccount(accounts, 'IVA_RETENIDO_POR_PAGAR')
        : resolvePendingIvaRetentionAccount(accounts);
      movements.push(makeDraft(accIvaRet, ref, 0, ivaRetCents, `Retención IVA ${ref} (${cfdi.emisorRfc})`));
    }
    if (localRetenidoCents > 0) {
      const accLocalRet = resolveLocalTaxLiabilityAccount(accounts);
      movements.push(makeDraft(accLocalRet, ref, 0, localRetenidoCents, `Retención Impuesto Local ${ref} (${cfdi.emisorRfc})`));
    }
    movements.push(
      makeDraft(
        accContrapartida,
        ref,
        0,
        totalCents,
        `${esPagado ? 'Pago' : 'Provisión'} ${ref} - ${cfdi.emisorNombre}`
      )
    );
    return {
      polizaType: overrides?.polizaType ?? (esPagado ? 'EGRESO' : 'DIARIO'),
      polizaConcept: `Gasto CFDI ${ref} - ${cfdi.emisorNombre}`,
      movements
    };
  }

  const accIngreso = resolveFiscalAccount(accounts, 'INGRESOS_TASA_16', opOverride);
  const accContrapartida = resolveFiscalAccount(
    accounts,
    esPagado ? 'BANCO_PRINCIPAL' : 'CLIENTES_NACIONALES',
    counterOverride
  );
  const accIva = esPagado
    ? resolveFiscalAccount(accounts, 'IVA_TRASLADADO_COBRADO')
    : resolveFiscalAccount(accounts, 'IVA_TRASLADADO_NO_COBRADO');

  movements.push(
    makeDraft(
      accContrapartida,
      ref,
      totalCents,
      0,
      `${esPagado ? 'Cobro' : 'Provisión'} ${ref} - ${cfdi.receptorNombre}`
    )
  );
  if (isrRetCents > 0) {
    const accIsrRet = resolveFiscalAccount(accounts, esPagado ? 'ISR_ACREDITABLE_RETENIDO' : 'ISR_RETENIDO_PENDIENTE_COBRO');
    movements.push(makeDraft(accIsrRet, ref, isrRetCents, 0, `Retención ISR clientes ${ref}`));
  }
  if (ivaRetCents > 0) {
    const accIvaRet = resolveFiscalAccount(accounts, esPagado ? 'IVA_ACREDITABLE_RETENIDO' : 'IVA_RETENIDO_PENDIENTE_COBRO');
    movements.push(makeDraft(accIvaRet, ref, ivaRetCents, 0, `Retención IVA clientes ${ref}`));
  }
  if (localRetenidoCents > 0) {
    const accLocalRet = resolveFiscalAccount(accounts, 'IMPUESTOS_LOCALES_RETENIDOS_ACREDITABLES');
    movements.push(makeDraft(accLocalRet, ref, localRetenidoCents, 0, `Retención Impuesto Local clientes ${ref}`));
  }
  appendSplitIncomeMovements(movements, cfdi, accounts, accIngreso, emitidaSubtotalCents, ref, opOverride);
  if (iepsCents > 0) {
    const accIeps = esPagado
      ? resolveFiscalAccount(accounts, 'IEPS_TRASLADADO_COBRADO')
      : resolveFiscalAccount(accounts, 'IEPS_TRASLADADO_NO_COBRADO');
    movements.push(makeDraft(accIeps, ref, 0, iepsCents, `IEPS Trasladado ${ref}`));
  }
  if (localTrasladadoCents > 0) {
    const accLocalTras = resolveLocalTaxLiabilityAccount(accounts);
    movements.push(makeDraft(accLocalTras, ref, 0, localTrasladadoCents, `Impuesto Local Trasladado ${ref}`));
  }
  appendSplitEmitidaIvaMovements(movements, cfdi, accounts, accIva, esPagado, ivaCents, ref);

  return {
    polizaType: overrides?.polizaType ?? (esPagado ? 'INGRESO' : 'DIARIO'),
    polizaConcept: `Ingreso CFDI ${ref} - ${cfdi.receptorNombre}`,
    movements
  };
}
