import { ambiguousBank, buildAddPosting, isBankCode, readAddPayments } from '../../shared/engine/add-posting';
import { acceptsCounter, settlementKind } from '../../shared/engine/add-posting-bank';
import { isBankAccount } from '../../shared/bank-registry';
import { bankChoiceRequired } from '../../shared/engine/add-posting-bank-choice';
import { buildAutoPolizaPlan, inferExpenseAccountForCfdi, resolveFiscalAccount } from '../../shared/accounting-engine';
import type { AutoPolizaMovementDraft } from '../../shared/engine/auto-poliza-types';
import type { Account, AccountWithBalance, CfdiDocument } from '../../shared/types';
import { isCashOrBankAccountCode, sanitizeCounterAccountCode } from './cfdiContabilizarOptions';

export function previewMovement({ accountCode, accountName, concepto, cargo, abono }: AutoPolizaMovementDraft) {
  return { code: accountCode, name: accountName, concepto, cargo, abono };
}

export type PreviewMovementRow = ReturnType<typeof previewMovement>;

/** Builds preview poliza movements for the contabilizar modal. */
export function buildContabilizarPreviewMovements(
  cfdi: CfdiDocument | null,
  affectableAccounts: AccountWithBalance[],
  operationAccountCode: string,
  counterAccountCode: string,
  pilot = true
) {
  if (!cfdi || affectableAccounts.length === 0) return [];
  try {
    const options = {
      operationAccountCode: operationAccountCode || undefined,
      counterAccountCode: counterAccountCode || undefined
    };
    const plan = bankChoiceRequired(affectableAccounts)
      ? buildAddPosting(cfdi, affectableAccounts, options, pilot)
      : buildAutoPolizaPlan(cfdi, affectableAccounts, options);
    if (pilot && !counterAccountCode && ambiguousBank(affectableAccounts) && plan.movements.some(m => isBankCode(m.accountCode))) return [];
    return plan.movements.map(previewMovement);
  } catch {
    return [];
  }
}

const TAX_OR_ADJUST_PREFIXES = ['113-', '118-', '119-', '208-', '209-', '211-', '213-', '216-', '701-', '702-', '801-'];

function findMovementByPrefixes(
  movements: ReadonlyArray<{ accountCode: string }>,
  prefixes: readonly string[]
): string | undefined {
  for (const prefix of prefixes) {
    const found = movements.find((m) => m.accountCode.startsWith(prefix));
    if (found) return found.accountCode;
  }
  return undefined;
}

/** Suggests initial operation & counter accounts when opening the contabilizar modal. */
export function resolveDefaultAccountsForCfdi(
  cfdi: CfdiDocument,
  accounts: AccountWithBalance[],
  opts?: { relatedIsPpd?: boolean; pilot?: boolean }
): { operationAccountCode: string; counterAccountCode: string } {
  const base = resolveDefaultAccountsRaw(cfdi, accounts);
  if (bankChoiceRequired(accounts)) {
    const nonBank = (code: string) => accounts.some(a => a.code === code && !isBankAccount(a)) ? code : '';
    const credit = cfdi.tipoComprobante !== 'P' && settlementKind(cfdi, opts?.relatedIsPpd) === 'credit';
    return { operationAccountCode: nonBank(base.operationAccountCode), counterAccountCode: credit ? nonBank(base.counterAccountCode) : '' };
  }
  if (!base.counterAccountCode || sanitizeCounterAccountCode(cfdi, opts?.relatedIsPpd, base.counterAccountCode)) {
    return opts?.pilot !== false && isBankCode(base.counterAccountCode) && ambiguousBank(accounts) ? { ...base, counterAccountCode: '' } : base;
  }
  const kind = cfdi.direction === 'EMITIDO' ? 'CLIENTES_NACIONALES' : 'PROVEEDORES_NACIONALES';
  try {
    const code = resolveFiscalAccount(accounts, kind).code;
    return { ...base, counterAccountCode: isCashOrBankAccountCode(code) ? '' : code };
  } catch {
    return { ...base, counterAccountCode: '' };
  }
}

export function registeredCounters(cfdi: CfdiDocument, accounts: Account[], relatedIsPpd?: boolean) {
  try {
    const payments = cfdi.tipoComprobante === 'P' ? readAddPayments(cfdi) : [];
    const kind = settlementKind(cfdi, relatedIsPpd, payments);
    const currency = payments[0]?.currency ?? cfdi.moneda;
    const label = {
      bank: `Banco del pago en ${currency}`, cash: `Caja en ${currency}`,
      other: 'Contracuenta del medio de pago',
      credit: cfdi.direction === 'EMITIDO' ? 'Cuenta por cobrar' : 'Cuenta por pagar'
    }[kind];
    return { label, accounts: accounts.filter(a => acceptsCounter(kind, a, cfdi, currency)) };
  } catch {
    // La vista previa muestra el motivo exacto del rechazo del REP.
    return { label: 'Contracuenta del pago', accounts: [] };
  }
}

function resolveDefaultAccountsRaw(
  cfdi: CfdiDocument,
  accounts: AccountWithBalance[]
): { operationAccountCode: string; counterAccountCode: string } {
  if (accounts.length === 0) {
    return { operationAccountCode: '', counterAccountCode: '' };
  }
  try {
    const plan = buildAutoPolizaPlan(cfdi, accounts);
    const nonTaxMovements = plan.movements.filter(
      (m) => !TAX_OR_ADJUST_PREFIXES.some((p) => m.accountCode.startsWith(p))
    );
    const esEmitido = cfdi.direction === 'EMITIDO';
    const esPue = cfdi.metodoPago === 'PUE';
    const pickAcc = (prefixes: readonly string[], fallbackRole: Parameters<typeof resolveFiscalAccount>[1]) =>
      findMovementByPrefixes(nonTaxMovements, prefixes) ?? resolveFiscalAccount(accounts, fallbackRole).code;

    if (cfdi.tipoComprobante === 'P') {
      return {
        operationAccountCode: pickAcc(esEmitido ? ['105-'] : ['201-'], esEmitido ? 'CLIENTES_NACIONALES' : 'PROVEEDORES_NACIONALES'),
        counterAccountCode: pickAcc(['102-', '101-'], 'BANCO_PRINCIPAL')
      };
    }
    if (cfdi.tipoComprobante === 'N') {
      return {
        operationAccountCode: pickAcc(['601-', '501-'], 'SUELDOS_Y_SALARIOS'),
        counterAccountCode: pickAcc(['102-', '101-', '107-'], 'BANCO_SECUNDARIO')
      };
    }
    if (cfdi.tipoComprobante === 'E') {
      if (esEmitido) {
        return {
          operationAccountCode: pickAcc(['402-', '401-'], 'DEVOLUCIONES_DESCUENTOS'),
          counterAccountCode: pickAcc(['105-', '102-', '101-'], 'CLIENTES_NACIONALES')
        };
      }
      return {
        operationAccountCode: findMovementByPrefixes(nonTaxMovements, ['601-', '501-', '115-']) ?? inferExpenseAccountForCfdi(cfdi, accounts).code,
        counterAccountCode: pickAcc(['201-', '205-', '102-', '101-'], 'PROVEEDORES_NACIONALES')
      };
    }
    if (esEmitido) {
      return {
        operationAccountCode: pickAcc(['401-', '402-', '403-'], 'INGRESOS_TASA_16'),
        counterAccountCode: pickAcc(esPue ? ['102-', '101-'] : ['105-'], esPue ? 'BANCO_PRINCIPAL' : 'CLIENTES_NACIONALES')
      };
    }
    return {
      operationAccountCode: findMovementByPrefixes(nonTaxMovements, ['601-', '501-', '15', '115-']) ?? inferExpenseAccountForCfdi(cfdi, accounts).code,
      counterAccountCode: pickAcc(esPue ? ['102-', '101-'] : ['201-', '205-'], esPue ? 'BANCO_PRINCIPAL' : 'PROVEEDORES_NACIONALES')
    };
  } catch {
    return { operationAccountCode: '', counterAccountCode: '' };
  }
}
