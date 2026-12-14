import type { CfdiDocument } from '../types';
import { resolveMatchingAccountingRule } from './auto-poliza-account-resolver';
import { isNonCashCreditNote } from './auto-poliza-helpers';
import type { AutoPolizaOverrides } from './auto-poliza-types';

export function resolvePostingOverrides(cfdi: CfdiDocument, overrides?: AutoPolizaOverrides) {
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
  return { matchedRule, effectiveOverrides };
}
