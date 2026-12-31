import type { CfdiDocument } from '../types';
import type { AccountingRuleDirection, AccountingRuleRecord, UpsertAccountingRulePayload } from '../types/accounting-rules.types';

export function ruleCriteria(payload: UpsertAccountingRulePayload) {
  const upper = (value?: string | null) => value?.trim().toUpperCase() || null;
  const direction: AccountingRuleDirection = payload.direction === 'EMITIDO' ? 'EMITIDO' : 'RECIBIDO';
  return {
    matchRfc: upper(payload.matchRfc),
    matchClaveProdServ: upper(payload.matchClaveProdServ),
    matchUsoCfdi: upper(payload.matchUsoCfdi),
    direction
  };
}

export function rulePriority(priority?: number) {
  return priority !== undefined && Number.isFinite(Number(priority)) ? Math.round(Number(priority)) : 10;
}

/**
 * Selecciona la regla contable aprendida de mayor especificidad y prioridad para un CFDI.
 * Precedencia: matchRfc (40) > matchClaveProdServ (20, +5 exacto) > matchUsoCfdi (10),
 * luego priority ASC (menor número = mayor prioridad).
 * Respeta tipoComprobante y metodoPago:
 * - Reglas de I/E nunca se aplican a REP 2.0 (tipo 'P') ni Traslado ('T').
 * - Una regla con banco (101-x / 102-x) aprendida para PUE jamás pisa Clientes/Proveedores en PPD.
 */
export function resolveMatchingAccountingRule(
  cfdi: Pick<CfdiDocument, 'direction' | 'emisorRfc' | 'receptorRfc' | 'claveProdServ' | 'usoCfdi'> &
    Partial<Pick<CfdiDocument, 'conceptoPrincipal' | 'tipoComprobante' | 'metodoPago' | 'formaPago'>>,
  rules?: readonly AccountingRuleRecord[] | null,
  opts?: { relatedIsPpd?: boolean }
): AccountingRuleRecord | null {
  if (!rules || rules.length === 0) return null;
  if (
    cfdi.tipoComprobante === 'P' ||
    cfdi.tipoComprobante === 'T' ||
    cfdi.tipoComprobante === 'N'
  ) {
    return null;
  }

  const counterpartyRfc = (
    cfdi.direction === 'RECIBIDO' ? cfdi.emisorRfc : cfdi.receptorRfc
  )
    .trim()
    .toUpperCase();
  const cfdiClave = (cfdi.claveProdServ || '').trim().toUpperCase();
  const cfdiUso = (cfdi.usoCfdi || '').trim().toUpperCase();

  let bestRule: AccountingRuleRecord | null = null;
  let bestScore = -1;

  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i];
    if (!rule || rule.isActive === false || (rule.direction !== 'ANY' && rule.direction !== cfdi.direction)) continue;
    const keyword = rule.matchKeyword?.trim().toUpperCase();
    if (keyword && !cfdi.conceptoPrincipal?.toUpperCase().includes(keyword)) continue;
    if (
      cfdi.tipoComprobante === 'E' &&
      cfdi.direction === 'EMITIDO' &&
      /^401/.test((rule.operationAccountCode || '').trim())
    ) {
      continue;
    }

    const ruleRfc = rule.matchRfc?.trim().toUpperCase() || '';
    const ruleClave = rule.matchClaveProdServ?.trim().toUpperCase() || '';
    const ruleUso = rule.matchUsoCfdi?.trim().toUpperCase() || '';
    if (!ruleRfc && !ruleClave && !ruleUso && !keyword) continue;

    if (ruleRfc && ruleRfc !== counterpartyRfc) continue;
    let exactClave = false;
    if (ruleClave) {
      if (cfdiClave === ruleClave) {
        exactClave = true;
      } else if (!(ruleClave.length >= 4 && cfdiClave.startsWith(ruleClave))) {
        continue;
      }
    }
    if (ruleUso && ruleUso !== cfdiUso) continue;

    const specificity =
      (ruleRfc ? 40 : 0) + (ruleClave ? (exactClave ? 25 : 20) : 0) + (ruleUso ? 10 : 0) + (keyword ? 1 : 0);

    if (
      bestRule === null ||
      specificity > bestScore ||
      (specificity === bestScore && rule.priority < bestRule.priority) ||
      (specificity === bestScore &&
        rule.priority === bestRule.priority &&
        rule.updatedAt > bestRule.updatedAt)
    ) {
      bestRule = rule;
      bestScore = specificity;
    }
  }

  if (!bestRule) return null;

  const counterCode = bestRule.counterAccountCode?.trim() || '';
  const isNonCashNc =
    cfdi.tipoComprobante === 'E' &&
    (cfdi.metodoPago === 'PPD' ||
      ['15', '17', '30', '99'].includes((cfdi.formaPago || '').trim()) ||
      Boolean(opts?.relatedIsPpd));
  if ((cfdi.metodoPago === 'PPD' || isNonCashNc) && /^(101|102)/.test(counterCode)) {
    return { ...bestRule, counterAccountCode: null };
  }
  if (cfdi.metodoPago === 'PUE' && !isNonCashNc && /^(105|107|201|205)/.test(counterCode)) {
    return { ...bestRule, counterAccountCode: null };
  }

  return bestRule;
}
