import type React from 'react';
import { NEGATIVE_INITIAL_BALANCE_ALLOWED_TYPES } from '../../shared/accounting-engine';
import type { AccountType, AccountWithBalance, Company } from '../../shared/types';
import { isValidAccountMask } from '../../lib/services/catalogo-csv.service';

export interface AccountEditorDraftState {
  editingAccountId: string | null;
  editingIsAffectable?: boolean;
  isAffectable?: boolean;
  formError: string | null;
  parentCode: string;
  code: string;
  name: string;
  satGroupCode: string;
  type: AccountType;
  nature: 'DEUDORA' | 'ACREEDORA';
  currency?: 'MXN' | 'USD';
  initialBalanceRaw: string;
}

export interface AccountEditorContext {
  isJanLocked?: boolean;
  isPeriodLocked?: boolean;
  activeCompany?: Company | null;
  currentYear?: number;
  parentAccounts: AccountWithBalance[];
  accounts: AccountWithBalance[];
  isSaving: boolean;
  isWriteBlocked?: boolean;
}

export interface AccountEditorActions {
  setIsAffectable?: (val: boolean) => void;
  setParentCode: (code: string) => void;
  setCode: (code: string) => void;
  setName: (name: string) => void;
  setSatGroupCode: (val: string) => void;
  setType: (t: AccountType) => void;
  setNature: (n: 'DEUDORA' | 'ACREEDORA') => void;
  setLevel: (l: number) => void;
  setCurrency?: (c: 'MXN' | 'USD') => void;
  setInitialBalanceRaw: (val: string) => void;
  suggestNextCodeForParent: (pCode: string) => string;
  onClose: () => void;
  onSave: () => void | Promise<unknown>;
}

export interface AccountEditorGroupedProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  draftState: AccountEditorDraftState;
  context: AccountEditorContext;
  actions: AccountEditorActions;
}

export interface AccountEditorLegacyProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  editingAccountId: string | null;
  editingIsAffectable?: boolean;
  isAffectable?: boolean;
  setIsAffectable?: (val: boolean) => void;
  isJanLocked?: boolean;
  isPeriodLocked?: boolean;
  activeCompany?: Company | null;
  currentYear?: number;
  formError: string | null;
  parentCode: string;
  setParentCode: (code: string) => void;
  parentAccounts: AccountWithBalance[];
  accounts: AccountWithBalance[];
  code: string;
  setCode: (code: string) => void;
  name: string;
  setName: (name: string) => void;
  satGroupCode: string;
  setSatGroupCode: (val: string) => void;
  type: AccountType;
  setType: (t: AccountType) => void;
  nature: 'DEUDORA' | 'ACREEDORA';
  setNature: (n: 'DEUDORA' | 'ACREEDORA') => void;
  setLevel: (l: number) => void;
  currency?: 'MXN' | 'USD';
  setCurrency?: (c: 'MXN' | 'USD') => void;
  initialBalanceRaw: string;
  setInitialBalanceRaw: (val: string) => void;
  suggestNextCodeForParent: (pCode: string) => string;
  onClose: () => void;
  onSave: () => void | Promise<unknown>;
  isSaving: boolean;
  isWriteBlocked?: boolean;
}

export type AccountEditorModalProps = AccountEditorGroupedProps | AccountEditorLegacyProps;

export function resolveAccountEditorProps(props: AccountEditorModalProps) {
  if ('draftState' in props) {
    return {
      dialogRef: props.dialogRef,
      isOpen: props.isOpen,
      draftState: props.draftState,
      context: props.context,
      actions: props.actions
    };
  }
  return {
    dialogRef: props.dialogRef,
    isOpen: props.isOpen,
    draftState: {
      editingAccountId: props.editingAccountId,
      editingIsAffectable: props.editingIsAffectable,
      isAffectable: props.isAffectable,
      formError: props.formError,
      parentCode: props.parentCode,
      code: props.code,
      name: props.name,
      satGroupCode: props.satGroupCode,
      type: props.type,
      nature: props.nature,
      currency: props.currency,
      initialBalanceRaw: props.initialBalanceRaw
    },
    context: {
      isJanLocked: props.isJanLocked,
      isPeriodLocked: props.isPeriodLocked,
      activeCompany: props.activeCompany,
      currentYear: props.currentYear,
      parentAccounts: props.parentAccounts,
      accounts: props.accounts,
      isSaving: props.isSaving,
      isWriteBlocked: props.isWriteBlocked
    },
    actions: {
      setIsAffectable: props.setIsAffectable,
      setParentCode: props.setParentCode,
      setCode: props.setCode,
      setName: props.setName,
      setSatGroupCode: props.setSatGroupCode,
      setType: props.setType,
      setNature: props.setNature,
      setLevel: props.setLevel,
      setCurrency: props.setCurrency,
      setInitialBalanceRaw: props.setInitialBalanceRaw,
      suggestNextCodeForParent: props.suggestNextCodeForParent,
      onClose: props.onClose,
      onSave: props.onSave
    }
  };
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
  const parsedInitBal = Number(initialBalanceRaw || 0);
  const isNegativeInitBalBlocked = Number.isFinite(parsedInitBal) && parsedInitBal < 0 && !NEGATIVE_INITIAL_BALANCE_ALLOWED_TYPES.has(type);
  const submitDisabledTitle = isWriteBlocked
    ? 'Periodo bloqueado o modo solo lectura'
    : hasBlockedAffectableParent
      ? 'La cuenta padre seleccionada es afectable y ya tiene actividad'
      : isDuplicateCode
        ? 'El código contable ya existe en el catálogo'
        : isMaskInvalid
          ? 'Usa segmentos alfanuméricos separados por guion (ej. 601-01-006)'
          : isNegativeInitBalBlocked
            ? `El rubro ${type} no permite saldo inicial negativo`
            : undefined;
  const isSubmitDisabled =
    isSaving || isWriteBlocked || hasBlockedAffectableParent || isDuplicateCode || isMaskInvalid || isNegativeInitBalBlocked;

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
    isNegativeInitBalBlocked,
    submitDisabledTitle,
    isSubmitDisabled
  };
}
