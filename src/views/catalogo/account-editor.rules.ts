import { fromCents, toCents, NEGATIVE_INITIAL_BALANCE_ALLOWED_TYPES } from '../../shared/accounting-engine';
import { isValidAccountMask } from '../../lib/services/catalogo-csv.service';
import type { AccountEditorDraftState, AccountEditorContext } from './account-editor.types';

export function parseSaldoInicial(raw: string): number | null {
  const value = raw.trim();
  if (value === '') return 0;
  if (!/^-?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  const amount = Number(value.replaceAll(',', ''));
  if (!Number.isSafeInteger(Math.round(amount * 100))) return null;
  return fromCents(toCents(amount));
}

export function computeAccountEditorState(params: {
  draftState: AccountEditorDraftState;
  context: AccountEditorContext;
  hasSetCurrency: boolean;
}) {
  const { draftState, context, hasSetCurrency } = params;
  const {
    editingAccountId,
    editingIsAffectable = true,
    isAffectable = true,
    parentCode,
    code,
    type,
    initialBalanceRaw
  } = draftState;
  const { isJanLocked = false, isPeriodLocked = false, accounts, isSaving, isWriteBlocked = false } = context;

  const editingAccount = editingAccountId ? accounts.find((a) => a.id === editingAccountId) : undefined;
  const editingHasMovements = Boolean(
    editingAccount &&
      (editingAccount.periodCharges > 0 ||
        editingAccount.periodCredits > 0 ||
        Math.abs(editingAccount.initialBalanceComputed - editingAccount.initialBalance) >= 0.01)
  );
  const isCurrencyLocked = Boolean(
    !hasSetCurrency || (editingAccountId && (isJanLocked || isPeriodLocked || editingHasMovements))
  );
  const currencyLockTitle = !hasSetCurrency
    ? 'La moneda contable se hereda de la configuración de la empresa'
    : isCurrencyLocked
      ? editingHasMovements
        ? 'No se puede cambiar la moneda de una cuenta que ya tiene movimientos registrados'
        : 'Existen periodos cerrados ante el SAT; la moneda no puede modificarse'
      : undefined;
  const selectedParent = parentCode ? accounts.find((a) => a.code === parentCode) : undefined;
  const computedLevel = Math.min(4, selectedParent ? selectedParent.level + 1 : 1);
  const parentHasActivity = Boolean(
    selectedParent &&
      (selectedParent.periodCharges > 0 ||
        selectedParent.periodCredits > 0 ||
        Math.abs(selectedParent.initialBalanceComputed) >= 0.01 ||
        Math.abs(selectedParent.initialBalance) >= 0.01)
  );
  const hasBlockedAffectableParent = Boolean(!editingAccountId && selectedParent?.isAffectable && parentHasActivity);
  const trimmedCode = code.trim();
  const isDuplicateCode = Boolean(!editingAccountId && trimmedCode && accounts.some((a) => a.code === trimmedCode));
  const isMaskInvalid = Boolean(!editingAccountId && trimmedCode && !isValidAccountMask(trimmedCode));
  const effectiveAffectable = editingAccountId ? editingIsAffectable : computedLevel === 1 ? false : computedLevel >= 3 ? true : isAffectable;
  const isAccumulative = !effectiveAffectable;
  const isFinancialFieldsLocked = Boolean((editingAccountId && isJanLocked) || isAccumulative);
  const financialLockBadge =
    editingAccountId && isJanLocked ? 'Enero cerrado' : isAccumulative ? 'Cuenta acumuladora' : null;
  const financialLockTitle =
    editingAccountId && isJanLocked
      ? 'Enero está cerrado ante el SAT; saldo inicial y naturaleza no pueden modificarse'
      : isAccumulative
        ? 'Las cuentas acumuladoras calculan su saldo automáticamente desde sus subcuentas'
        : undefined;
  const parsedInitBal = parseSaldoInicial(initialBalanceRaw);
  const invalidBalance = parsedInitBal === null;
  const isNegativeInitBalBlocked = parsedInitBal !== null && parsedInitBal < 0 && !NEGATIVE_INITIAL_BALANCE_ALLOWED_TYPES.has(type);
  const submitDisabledTitle = isWriteBlocked
    ? 'Periodo bloqueado o modo solo lectura'
    : hasBlockedAffectableParent
      ? 'La cuenta padre seleccionada es afectable y ya tiene actividad'
      : isDuplicateCode
        ? 'El código contable ya existe en el catálogo'
        : isMaskInvalid
          ? 'Usa segmentos alfanuméricos separados por guion (ej. 601-01-006)'
          : invalidBalance ? 'Ingresa un saldo inicial válido.' : isNegativeInitBalBlocked
            ? `El rubro ${type} no permite saldo inicial negativo`
            : undefined;
  const isSubmitDisabled =
    isSaving || isWriteBlocked || hasBlockedAffectableParent || isDuplicateCode || isMaskInvalid || invalidBalance || isNegativeInitBalBlocked;

  return {
    isCurrencyLocked,
    currencyLockTitle,
    selectedParent,
    computedLevel,
    parentHasActivity,
    hasBlockedAffectableParent,
    trimmedCode,
    isDuplicateCode,
    isMaskInvalid,
    effectiveAffectable,
    isFinancialFieldsLocked,
    financialLockBadge,
    financialLockTitle,
    invalidBalance,
    isNegativeInitBalBlocked,
    submitDisabledTitle,
    isSubmitDisabled
  };
}
