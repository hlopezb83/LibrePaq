import type { Account, CfdiDocument, PolizaType } from '../types';
import type { AutoPolizaMovementDraft, AutoPolizaOverrides } from './auto-poliza-types';
import { inferExpenseAccountForCfdi, resolveFiscalAccount } from './auto-poliza-account-resolver';
import { appendDeferredIvaRetenidoMovements, appendRecibidoDeductibleMovements } from './auto-poliza-deductible';
import { appendCreditNoteFxDifference, creditNoteHistoricBridgeCents, creditNoteHistoricCounterCents, isCashOrBankAccountRef, resolveCreditNoteHistoricTc } from './auto-poliza-credit-note-fx';
import { extractCfdiRuleContext, resolveLocalTaxLiabilityAccount } from './auto-poliza-helpers';
import { makeDraft } from './auto-poliza-movement';
import {
  resolvePendingIsrRetentionAccount,
  resolvePendingIvaRetentionAccount,
  resolveRecibidoIsrRetentionAccount
} from './rep-accounting-lines';

export function buildCreditNoteEgresoMovements(
  cfdi: CfdiDocument,
  accounts: readonly Account[],
  overrides?: AutoPolizaOverrides
): { polizaType: PolizaType; polizaConcept: string; movements: AutoPolizaMovementDraft[] } {
  const {
    esRecibido, esPagado, ref, ivaCents, isrRetCents, ivaRetCents, totalCents,
    localRetenidoCents, iepsCents, localTrasladadoCents,
    effectiveSubtotalCents, emitidaSubtotalCents, opOverride, counterOverride: rawCounterOverride
  } = extractCfdiRuleContext(cfdi, overrides);
  const movements: AutoPolizaMovementDraft[] = [];
  // P1-03: una NC sobre PPD / forma no efectivo jamás debe fugarse a 101/102 por override manual.
  const counterOverride =
    !esPagado && isCashOrBankAccountRef(accounts, rawCounterOverride) ? undefined : rawCounterOverride;
  const historicTc = esPagado ? undefined : resolveCreditNoteHistoricTc(cfdi, overrides);
  const counterCents = creditNoteHistoricCounterCents(cfdi, historicTc, totalCents);
  const bridgeIvaCents = !esPagado ? creditNoteHistoricBridgeCents(cfdi.ivaTrasladado, historicTc, ivaCents) : ivaCents;
  const bridgeIsrRetCents = !esPagado ? creditNoteHistoricBridgeCents(cfdi.isrRetenido, historicTc, isrRetCents) : isrRetCents;
  const bridgeIvaRetCents = !esPagado ? creditNoteHistoricBridgeCents(cfdi.ivaRetenido, historicTc, ivaRetCents) : ivaRetCents;

  if (esRecibido) {
    const accGasto = inferExpenseAccountForCfdi(cfdi, accounts, opOverride);
    const accContrapartida = resolveFiscalAccount(accounts, esPagado ? 'BANCO_PRINCIPAL' : 'PROVEEDORES_NACIONALES', counterOverride);
    const accIva = resolveFiscalAccount(accounts, esPagado ? 'IVA_ACREDITABLE_PAGADO' : 'IVA_PENDIENTE_PAGO');
    const ivaPendEnteroCents = esPagado && bridgeIvaRetCents > 0 ? Math.min(bridgeIvaCents, bridgeIvaRetCents) : 0;

    movements.push(makeDraft(accContrapartida, ref, counterCents, 0, `Nota de Crédito proveedor ${cfdi.emisorNombre}`));
    if (bridgeIsrRetCents > 0) {
      const accIsrRet = esPagado
        ? resolveRecibidoIsrRetentionAccount(cfdi, accounts)
        : resolvePendingIsrRetentionAccount(cfdi, accounts);
      movements.push(makeDraft(accIsrRet, ref, bridgeIsrRetCents, 0, `Reverso Retención ISR Nota Crédito ${ref}`));
    }
    if (bridgeIvaRetCents > 0) {
      const accIvaRet = esPagado
        ? resolveFiscalAccount(accounts, 'IVA_RETENIDO_POR_PAGAR')
        : resolvePendingIvaRetentionAccount(accounts);
      movements.push(makeDraft(accIvaRet, ref, bridgeIvaRetCents, 0, `Reverso Retención IVA Nota Crédito ${ref}`));
    }
    if (localRetenidoCents > 0) {
      const accLocalRet = resolveLocalTaxLiabilityAccount(accounts);
      movements.push(makeDraft(accLocalRet, ref, localRetenidoCents, 0, `Reverso Retención Local Nota Crédito ${ref}`));
    }
    appendRecibidoDeductibleMovements({
      movements, accounts, accGasto, accIva, ref,
      conceptoPrincipal: cfdi.conceptoPrincipal,
      subtotalCents: effectiveSubtotalCents,
      ivaCents: Math.max(0, bridgeIvaCents - ivaPendEnteroCents),
      deductiblePct: overrides?.deductiblePct,
      isCreditNoteReversal: true
    });
    if (ivaPendEnteroCents > 0) {
      const deferredMovs: AutoPolizaMovementDraft[] = [];
      appendDeferredIvaRetenidoMovements({
        movements: deferredMovs, accounts, accIvaRetPend: resolveFiscalAccount(accounts, 'IVA_RETENIDO_PENDIENTE_ENTERO'),
        ref, ivaRetPendCents: ivaPendEnteroCents, ivaGrossCents: bridgeIvaCents, deductiblePct: overrides?.deductiblePct
      });
      for (const m of deferredMovs) movements.push({ ...m, cargo: 0, abono: m.cargo, concepto: `Reverso ${m.concepto}` });
    }
    if (historicTc) appendCreditNoteFxDifference(movements, accounts, ref);
    return {
      polizaType: overrides?.polizaType ?? 'DIARIO',
      polizaConcept: `Nota de Crédito Recibida ${ref} - ${cfdi.emisorNombre}`,
      movements
    };
  }

  const accDevoluciones = resolveFiscalAccount(accounts, 'DEVOLUCIONES_DESCUENTOS', opOverride);
  const accContrapartida = resolveFiscalAccount(
    accounts,
    esPagado ? 'BANCO_PRINCIPAL' : 'CLIENTES_NACIONALES',
    counterOverride
  );
  const accIva = esPagado
    ? resolveFiscalAccount(accounts, 'IVA_TRASLADADO_COBRADO')
    : resolveFiscalAccount(accounts, 'IVA_TRASLADADO_NO_COBRADO');

  movements.push(
    makeDraft(accDevoluciones, ref, emitidaSubtotalCents, 0, `Nota de Crédito: ${cfdi.conceptoPrincipal}`)
  );
  if (iepsCents > 0) {
    const accIeps = esPagado
      ? resolveFiscalAccount(accounts, 'IEPS_TRASLADADO_COBRADO')
      : resolveFiscalAccount(accounts, 'IEPS_TRASLADADO_NO_COBRADO');
    movements.push(makeDraft(accIeps, ref, iepsCents, 0, `Ajuste IEPS Trasladado Nota de Crédito ${ref}`));
  }
  if (localTrasladadoCents > 0) {
    const accLocalTras = resolveLocalTaxLiabilityAccount(accounts);
    movements.push(makeDraft(accLocalTras, ref, localTrasladadoCents, 0, `Ajuste Impuesto Local Trasladado NC ${ref}`));
  }
  if (bridgeIvaCents > 0) {
    movements.push(makeDraft(accIva, ref, bridgeIvaCents, 0, `Ajuste IVA Trasladado Nota de Crédito ${ref}`));
  }
  if (bridgeIsrRetCents > 0) {
    const accIsrRet = resolveFiscalAccount(accounts, esPagado ? 'ISR_ACREDITABLE_RETENIDO' : 'ISR_RETENIDO_PENDIENTE_COBRO');
    movements.push(makeDraft(accIsrRet, ref, 0, bridgeIsrRetCents, `Ajuste Retención ISR Nota Crédito ${ref}`));
  }
  if (bridgeIvaRetCents > 0) {
    const accIvaRet = resolveFiscalAccount(accounts, esPagado ? 'IVA_ACREDITABLE_RETENIDO' : 'IVA_RETENIDO_PENDIENTE_COBRO');
    movements.push(makeDraft(accIvaRet, ref, 0, bridgeIvaRetCents, `Ajuste Retención IVA Nota Crédito ${ref}`));
  }
  if (localRetenidoCents > 0) {
    const accLocalRet = resolveFiscalAccount(accounts, 'IMPUESTOS_LOCALES_RETENIDOS_ACREDITABLES');
    movements.push(makeDraft(accLocalRet, ref, 0, localRetenidoCents, `Ajuste Retención Local Nota Crédito ${ref}`));
  }
  movements.push(
    makeDraft(accContrapartida, ref, 0, counterCents, `Aplicación Nota de Crédito a ${cfdi.receptorNombre}`)
  );
  if (historicTc) appendCreditNoteFxDifference(movements, accounts, ref);

  return {
    polizaType: overrides?.polizaType ?? 'DIARIO',
    polizaConcept: `Nota de Crédito Emitida ${ref} - ${cfdi.receptorNombre}`,
    movements
  };
}
