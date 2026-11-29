import type { Account, CfdiDocument, PolizaType } from '../types';
import type { AutoPolizaMovementDraft, AutoPolizaOverrides } from './auto-poliza-types';
import { inferExpenseAccountForCfdi, resolveFiscalAccount } from './auto-poliza-account-resolver';
import { appendDeferredIvaRetenidoMovements, appendRecibidoDeductibleMovements } from './auto-poliza-deductible';
import { buildPayrollNominaMovements } from './auto-poliza-nomina';
import {
  appendCreditNoteFxDifference,
  creditNoteHistoricBridgeCents,
  creditNoteHistoricCounterCents,
  isCashOrBankAccountRef,
  resolveCreditNoteHistoricTc
} from './auto-poliza-credit-note-fx';
import {
  buildPaymentRepMovements,
  computeNonIvaTaxCents,
  extractCfdiRuleContext,
  makeDraft,
  resolveLocalTaxLiabilityAccount,
  resolvePendingIsrRetentionAccount,
  resolvePendingIvaRetentionAccount,
  resolveRecibidoIsrRetentionAccount,
  toMxnCents
} from './auto-poliza-helpers';
import { toCents } from './invariants-and-math';

export { buildPaymentRepMovements, buildPayrollNominaMovements, computeNonIvaTaxCents, makeDraft, toMxnCents };

function findRateAccount(accounts: readonly Account[], pfx: string, satGroups: readonly string[], nameRe: RegExp): Account | undefined {
  return (
    accounts.find((a) => a.isAffectable && satGroups.includes(a.satGroupCode ?? '')) ??
    accounts.find((a) => a.isAffectable && a.code.startsWith(pfx) && nameRe.test(a.name))
  );
}

function appendSplitIncomeMovements(
  movements: AutoPolizaMovementDraft[], cfdi: CfdiDocument, accounts: readonly Account[],
  accDefault: Account, emitidaSubtotalCents: number, ref: string, opOverride?: string
): void {
  const tb = cfdi.taxBreakdown as (CfdiDocument['taxBreakdown'] & { baseNoObjeto?: number }) | null | undefined;
  const b16 = tb ? Math.max(0, toCents(tb.base16)) : 0;
  const b8 = tb ? Math.max(0, toCents(tb.base8)) : 0;
  const b0 = tb ? Math.max(0, toCents(tb.base0)) : 0;
  const bEx = tb ? Math.max(0, toCents(tb.baseExento)) : 0;
  const bNoObj = tb ? Math.max(0, toCents(tb.baseNoObjeto ?? 0)) : 0;
  const rawTotal = b16 + b8 + b0 + bEx + bNoObj;
  if (opOverride || rawTotal <= 0 || emitidaSubtotalCents <= 0) {
    movements.push(makeDraft(accDefault, ref, 0, emitidaSubtotalCents, cfdi.conceptoPrincipal));
    return;
  }
  const acc8 = b8 > 0 ? findRateAccount(accounts, '401', [], /8%|frontera/i) : undefined;
  const acc0 = b0 > 0 ? findRateAccount(accounts, '401', ['401.04', '401.10'], /\b0%|tasa\s*0/i) : undefined;
  const accEx = bEx > 0 ? findRateAccount(accounts, '401', ['401.07'], /exent/i) : undefined;
  const accNoObj = bNoObj > 0 ? findRateAccount(accounts, '401', [], /no\s*objeto/i) : undefined;
  const grouped = new Map<string, { acc: Account; weight: number; label: string }>();
  for (const p of [
    { acc: accDefault, weight: b16, label: cfdi.conceptoPrincipal, key: accDefault.id },
    { acc: acc8 ?? accDefault, weight: b8, label: `${cfdi.conceptoPrincipal} (Tasa 8%)`, key: (acc8 ?? accDefault).id },
    { acc: acc0 ?? accDefault, weight: b0, label: `${cfdi.conceptoPrincipal} (Tasa 0%)`, key: (acc0 ?? accDefault).id },
    { acc: accEx ?? accDefault, weight: bEx, label: `${cfdi.conceptoPrincipal} (Exento)`, key: (accEx ?? accDefault).id },
    { acc: accNoObj ?? accDefault, weight: bNoObj, label: `${cfdi.conceptoPrincipal} (No Objeto)`, key: `${(accNoObj ?? accDefault).id}:noObj` }
  ]) {
    if (p.weight <= 0) continue;
    const cur = grouped.get(p.key);
    if (cur) cur.weight += p.weight;
    else grouped.set(p.key, { acc: p.acc, weight: p.weight, label: p.label });
  }
  const entries = [...grouped.values()];
  if (entries.length <= 1) {
    const single = entries[0];
    movements.push(makeDraft(single?.acc ?? accDefault, ref, 0, emitidaSubtotalCents, bNoObj > 0 && b16 === 0 && b8 === 0 && b0 === 0 && bEx === 0 ? `${cfdi.conceptoPrincipal} (No Objeto)` : cfdi.conceptoPrincipal));
    return;
  }
  let assigned = 0;
  entries.forEach((e, idx) => {
    const cents = idx === entries.length - 1 ? Math.max(0, emitidaSubtotalCents - assigned) : Math.round((emitidaSubtotalCents * e.weight) / rawTotal);
    assigned += cents;
    if (cents > 0) movements.push(makeDraft(e.acc, ref, 0, cents, e.label));
  });
}

function appendSplitEmitidaIvaMovements(
  movements: AutoPolizaMovementDraft[], cfdi: CfdiDocument, accounts: readonly Account[],
  accIvaDefault: Account, esPagado: boolean, ivaCents: number, ref: string
): void {
  if (ivaCents <= 0) return;
  const tb = cfdi.taxBreakdown;
  const i16 = tb ? Math.max(0, toMxnCents(tb.iva16, cfdi)) : 0;
  const i8 = tb ? Math.max(0, toMxnCents(tb.iva8, cfdi)) : 0;
  const netSub = Math.max(0, toMxnCents(cfdi.subtotal, cfdi) - toMxnCents(cfdi.descuento, cfdi));
  const inferred8 = !tb && netSub > 0 && Math.abs(ivaCents / netSub - 0.08) < 0.015;
  const accIva8 = (i8 > 0 || inferred8) ? findRateAccount(accounts, esPagado ? '208' : '209', [], /8%|frontera/i) : undefined;
  if (i8 > 0 && i16 > 0) {
    if (accIva8 && accIva8.id !== accIvaDefault.id) {
      const c8 = Math.min(ivaCents, Math.round((ivaCents * i8) / (i16 + i8)));
      movements.push(makeDraft(accIvaDefault, ref, 0, ivaCents - c8, `IVA 16% ${ref}`), makeDraft(accIva8, ref, 0, c8, `IVA 8% ${ref}`));
    } else {
      movements.push(makeDraft(accIvaDefault, ref, 0, ivaCents, `IVA 16% / 8% ${ref}`));
    }
    return;
  }
  movements.push(makeDraft((i8 > 0 || inferred8) ? (accIva8 ?? accIvaDefault) : accIvaDefault, ref, 0, ivaCents, `${(i8 > 0 || inferred8) ? 'IVA 8%' : 'IVA 16%'} ${ref}`));
}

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
        ref, ivaRetPendCents: ivaPendEnteroCents, deductiblePct: overrides?.deductiblePct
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
        ref, ivaRetPendCents: ivaPendEnteroCents, deductiblePct: overrides?.deductiblePct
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
