import type { Account, CfdiDocument } from '../types';
import {
  assertAccountingInvariant,
  fromCents,
  sumCents,
  toCents
} from './invariants-and-math';
import {
  buildCreditNoteEgresoMovements,
  buildPaymentRepMovements,
  buildPayrollNominaMovements,
  buildStandardIngresoMovements
} from './auto-poliza-rules';
import {
  resolveFiscalAccount,
  inferExpenseAccountForCfdi,
  resolveMatchingAccountingRule,
  resolveNonDeductibleAccount
} from './auto-poliza-account-resolver';
import { isNonCashCreditNote } from './auto-poliza-helpers';
import type {
  AutoPolizaMovementDraft,
  AutoPolizaOverrides,
  AutoPolizaPlan
} from './auto-poliza-types';

export type { AutoPolizaMovementDraft, AutoPolizaOverrides, AutoPolizaPlan };
export {
  resolveFiscalAccount,
  inferExpenseAccountForCfdi,
  resolveMatchingAccountingRule,
  resolveNonDeductibleAccount
};


export type AutoPolizaPlanWithSegment = AutoPolizaPlan & {
  businessSegmentId?: string | null;
  movements: Array<AutoPolizaMovementDraft & { businessSegmentId?: string | null }>;
};

/**
 * NASA Power of 10 - Reglas 1, 4, 5, 8 y 9 (H-01, H-03, H-04):
 * Motor único y determinista de generación de pólizas desde un CFDI 4.0.
 * Consumido tanto por el Backend como por las previsualizaciones de UI.
 */
export function buildAutoPolizaPlan(
  cfdi: CfdiDocument,
  accounts: readonly Account[],
  overrides?: AutoPolizaOverrides & { businessSegmentId?: string | null }
): AutoPolizaPlanWithSegment {
  assertAccountingInvariant(
    Boolean(cfdi && cfdi.uuid),
    'INVALID_CFDI',
    'El comprobante CFDI es inválido o carece de UUID.'
  );
  assertAccountingInvariant(
    cfdi.statusSat !== 'CANCELADO',
    'CFDI_CANCELADO',
    'No es posible contabilizar un CFDI con estatus CANCELADO ante el SAT.'
  );
  assertAccountingInvariant(
    cfdi.tipoComprobante !== 'T',
    'CFDI_TRASLADO',
    'Los CFDI de Traslado (Tipo T / Carta Porte) tienen importe cero y no generan asiento contable.'
  );
  const headerMoneda = (cfdi.moneda || 'MXN').trim().toUpperCase();
  const hasInvalidForeignTc =
    headerMoneda !== 'MXN' &&
    headerMoneda !== 'XXX' &&
    (!Number.isFinite(Number(cfdi.tipoCambio)) || Number(cfdi.tipoCambio) <= 0);
  assertAccountingInvariant(
    cfdi.tipoCambioInvalido !== true && !hasInvalidForeignTc,
    'INVALID_EXCHANGE_RATE',
    `El CFDI ${cfdi.uuid} tiene un tipo de cambio o equivalencia cambiaria inválida (${cfdi.moneda} / TC: ${cfdi.tipoCambio}).`
  );
  assertAccountingInvariant(
    cfdi.tipoComprobante === 'P' || toCents(cfdi.descuento) <= toCents(cfdi.subtotal),
    'INVALID_CFDI_DISCOUNT',
    `El descuento del CFDI ${cfdi.uuid} (${cfdi.descuento}) no puede exceder el subtotal (${cfdi.subtotal}).`
  );
  assertAccountingInvariant(
    accounts.length > 0,
    'EMPTY_ACCOUNTS',
    'No existen cuentas en el catálogo para generar la póliza.'
  );

  const matchedRule = resolveMatchingAccountingRule(cfdi, overrides?.rules, {
    relatedIsPpd: overrides?.relatedIsPpd
  });
  const manualOp =
    (overrides?.operationAccountCode ?? overrides?.expenseOrIncomeAccountId)?.trim() || undefined;
  const manualCounter =
    (overrides?.counterAccountCode ?? overrides?.bankOrCounterpartyAccountId)?.trim() || undefined;
  const isRep = cfdi.tipoComprobante === 'P';

  const ruleCounterRaw = matchedRule?.counterAccountCode?.trim() || undefined;
  const nonCashNc = isNonCashCreditNote(cfdi, overrides);
  const safeRuleCounter =
    ruleCounterRaw &&
    !((cfdi.metodoPago === 'PPD' || nonCashNc) && /^(101|102)/.test(ruleCounterRaw)) &&
    !(cfdi.metodoPago === 'PUE' && !nonCashNc && /^(105|107|201|205)/.test(ruleCounterRaw))
      ? ruleCounterRaw
      : undefined;

  const tp = overrides?.thirdParty;
  const tpRole = tp?.rol;
  const isTpRoleCompatible =
    !tpRole ||
    tpRole === 'AMBOS' ||
    (cfdi.direction === 'RECIBIDO' && tpRole === 'PROVEEDOR') ||
    (cfdi.direction === 'EMITIDO' && tpRole === 'CLIENTE');

  const tpOpRaw = isTpRoleCompatible ? tp?.cuentaOperacionCode?.trim() || undefined : undefined;
  const safeTpOp =
    tpOpRaw &&
    !(cfdi.tipoComprobante === 'E' && cfdi.direction === 'EMITIDO' && /^401/.test(tpOpRaw))
      ? tpOpRaw
      : undefined;
  const tpCounterRaw = isTpRoleCompatible ? tp?.cuentaContrapartidaCode?.trim() || undefined : undefined;
  const safeTpCounter =
    tpCounterRaw &&
    !((cfdi.metodoPago === 'PPD' || nonCashNc || isRep) && /^(101|102)/.test(tpCounterRaw))
      ? tpCounterRaw
      : undefined;

  const isGastoSinCfdi = Boolean(
    cfdi.isForeignNoCfdi && cfdi.emisorRfc?.trim().toUpperCase() === 'XAXX010101000'
  );
  const relatedKey = (cfdi.uuidRelacionado || '').trim().toUpperCase();
  const relatedDedPct =
    cfdi.tipoComprobante === 'E' && relatedKey
      ? overrides?.relatedDocsMetaByUuid?.[relatedKey]?.deductiblePct
      : undefined;
  const resolvedDeductiblePct = isRep
    ? overrides?.deductiblePct
    : isGastoSinCfdi
      ? (overrides?.deductiblePct ?? cfdi.deductiblePct ?? 0)
      : (overrides?.deductiblePct ??
        relatedDedPct ??
        matchedRule?.deductiblePct ??
        cfdi.deductiblePct);

  const effectiveOverrides: AutoPolizaOverrides | undefined =
    overrides || matchedRule || resolvedDeductiblePct !== undefined
      ? {
          ...overrides,
          operationAccountCode: isRep
            ? manualOp ?? safeTpCounter
            : manualOp ?? matchedRule?.operationAccountCode ?? safeTpOp,
          counterAccountCode: isRep
            ? manualCounter
            : manualCounter ??
              safeRuleCounter ??
              (cfdi.metodoPago === 'PPD' || nonCashNc ? safeTpCounter : undefined),
          deductiblePct: resolvedDeductiblePct
        }
      : undefined;

  const built =
    cfdi.tipoComprobante === 'P'
      ? buildPaymentRepMovements(cfdi, accounts, effectiveOverrides)
      : cfdi.tipoComprobante === 'N'
        ? buildPayrollNominaMovements(cfdi, accounts, effectiveOverrides)
        : cfdi.tipoComprobante === 'E'
          ? buildCreditNoteEgresoMovements(cfdi, accounts, effectiveOverrides)
          : buildStandardIngresoMovements(cfdi, accounts, effectiveOverrides);

  const totalCargoCents = sumCents(built.movements.map((m) => m.cargo));
  const totalAbonoCents = sumCents(built.movements.map((m) => m.abono));

  // Ajuste de redondeo fiscal (1..5 centavos MXN o equivalente cambiario de $0.02 divisa extranjera)
  // Se aplica preferentemente sobre la partida de resultados (4xx/5xx/6xx/7xx/8xx) para no alterar Bancos/Clientes
  const diffCents = totalCargoCents - totalAbonoCents;
  const isForeign =
    Boolean(cfdi.moneda && cfdi.moneda.toUpperCase() !== 'MXN') && (cfdi.tipoCambio || 1) > 1;
  const maxRoundingCents = isForeign ? Math.max(5, Math.ceil((cfdi.tipoCambio || 1) * 2)) : 5;
  if (diffCents !== 0 && Math.abs(diffCents) <= maxRoundingCents && built.movements.length > 0) {
    // P1-03: el redondeo nunca se absorbe en Caja/Bancos (101/102), Clientes (105) ni Proveedores (201).
    const resultLine =
      built.movements.find((m) => /^[45678]/.test(m.accountCode)) ??
      built.movements.find((m) => !/^(101|102|105|201)/.test(m.accountCode));
    if (resultLine) {
      if (resultLine.cargo > 0 && toCents(resultLine.cargo) > diffCents) {
        resultLine.cargo = fromCents(toCents(resultLine.cargo) - diffCents);
      } else if (resultLine.abono > 0 && toCents(resultLine.abono) + diffCents > 0) {
        resultLine.abono = fromCents(toCents(resultLine.abono) + diffCents);
      }
    }
  }

  const finalCargoCents = sumCents(built.movements.map((m) => m.cargo));
  const finalAbonoCents = sumCents(built.movements.map((m) => m.abono));
  const segmentId = overrides?.businessSegmentId?.trim() || null;
  const rawCfdiMoneda = (cfdi.moneda || 'MXN').trim().toUpperCase();
  const drMoneda = (cfdi.relatedDocs?.[0]?.monedaDr || '').trim().toUpperCase();
  const cfdiTc = Number(cfdi.tipoCambio || 0);
  const relatedTcValues = Object.values(overrides?.relatedOriginalTipoCambioByUuid ?? {}).filter(
    (v) => Number.isFinite(v) && v > 0
  );
  const fallbackHistTc =
    overrides?.relatedOriginalTipoCambio && overrides.relatedOriginalTipoCambio > 0
      ? overrides.relatedOriginalTipoCambio
      : relatedTcValues.length > 0
        ? relatedTcValues[0]!
        : 0;
  const isRepOrNc = cfdi.tipoComprobante === 'P' || cfdi.tipoComprobante === 'E';
  const accById = new Map(accounts.map((a) => [a.id, a]));
  const movements = built.movements.map((m) => {
    const acc = accById.get(m.accountId);
    const accCur = (acc?.currency || 'MXN').trim().toUpperCase();
    const isUsdTarget = accCur !== 'MXN' || /^(?:102|105|201)-02(?:-|$)/.test(m.accountCode);
    const effectiveMoneda =
      rawCfdiMoneda === 'XXX'
        ? (drMoneda && drMoneda !== 'XXX' ? drMoneda : accCur !== 'MXN' ? accCur : 'MXN')
        : rawCfdiMoneda;
    const isCounterpartyLine = isRepOrNc && /^(?:105|201)(?:-|$)/.test(m.accountCode);
    const lineTc = isCounterpartyLine && fallbackHistTc > 0 ? fallbackHistTc : cfdiTc;
    const hasMe =
      effectiveMoneda !== 'MXN' &&
      lineTc > 0 &&
      isUsdTarget &&
      (accCur === 'MXN' || accCur === effectiveMoneda);
    const tcFixed = hasMe ? Number(lineTc.toFixed(6)) : null;
    const hasExplicitMe = m.cargoMe !== undefined || m.abonoMe !== undefined;
    return {
      ...m,
      ...(hasMe && tcFixed && !hasExplicitMe
        ? {
            cargoMe: m.cargo > 0 ? fromCents(Math.round(toCents(m.cargo) / tcFixed)) : 0,
            abonoMe: m.abono > 0 ? fromCents(Math.round(toCents(m.abono) / tcFixed)) : 0,
            tipoCambio: tcFixed
          }
        : {}),
      ...(segmentId ? { businessSegmentId: segmentId } : {})
    };
  });

  return {
    polizaType: built.polizaType,
    polizaConcept: built.polizaConcept,
    movements,
    totalCargo: fromCents(finalCargoCents),
    totalAbono: fromCents(finalAbonoCents),
    isBalanced: finalCargoCents > 0 && finalCargoCents === finalAbonoCents,
    matchedRule,
    ...(segmentId ? { businessSegmentId: segmentId } : {})
  };
}
