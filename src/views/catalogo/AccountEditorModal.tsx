import { useEffect, useRef, useState } from 'react';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { computeAccountEditorState, resolveAccountEditorProps, type AccountEditorActions, type AccountEditorContext, type AccountEditorDraftState, type AccountEditorGroupedProps, type AccountEditorModalProps } from './account-editor.types';
import { FormularioDeCuenta } from './FormularioDeCuenta';

export type {
  AccountEditorActions,
  AccountEditorContext,
  AccountEditorDraftState,
  AccountEditorGroupedProps,
  AccountEditorModalProps
};

export function useEdicionDeCuenta(props: AccountEditorModalProps) {
  const { dialogRef, isOpen, draftState, context, actions } = resolveAccountEditorProps(props);
  const {
    editingAccountId,
    isAffectable = true,
    formError,
    parentCode,
    code,
    name,
    satGroupCode,
    type,
    nature,
    currency = 'MXN',
    initialBalanceRaw
  } = draftState;
  const {
    activeCompany,
    currentYear,
    parentAccounts,
    accounts,
    isSaving
  } = context;
  const {
    setIsAffectable,
    setParentCode,
    setCode,
    setName,
    setSatGroupCode,
    setType,
    setNature,
    setLevel,
    setCurrency,
    setInitialBalanceRaw,
    suggestNextCodeForParent,
    onClose,
    onSave
  } = actions;
  const {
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
    isNegativeInitBalBlocked, invalidBalance,
    submitDisabledTitle,
    isSubmitDisabled
  } = computeAccountEditorState({ draftState, context, hasSetCurrency: Boolean(setCurrency) });

  const submitLock = useSubmitLock();
  const prevIsOpenRef = useRef(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [initialSnapshot, setInitialSnapshot] = useState<string | null>(null);
  const currentSnapshot = JSON.stringify({ parentCode, code, name, satGroupCode, type, nature, isAffectable, currency, initialBalanceRaw });

  useEffect(() => {
    const justOpened = isOpen && !prevIsOpenRef.current;
    prevIsOpenRef.current = isOpen;
    if (justOpened) {
      setShowDiscardConfirm(false);
      setInitialSnapshot(currentSnapshot);
    } else if (!isOpen) {
      setShowDiscardConfirm(false);
      setInitialSnapshot(null);
    }
  }, [isOpen, currentSnapshot]);

  const isDirty = Boolean(isOpen && initialSnapshot !== null && currentSnapshot !== initialSnapshot);
  const requestClose = () => {
    if (isSaving) return;
    if (isDirty) {
      setShowDiscardConfirm(true);
      return;
    }
    setShowDiscardConfirm(false);
    onClose();
  };

  return {
    dialogRef, isOpen, editingAccountId, isAffectable, formError, parentCode, code, name,
    satGroupCode, type, nature, currency, initialBalanceRaw, activeCompany, currentYear,
    parentAccounts, accounts, isSaving, setIsAffectable, setParentCode, setCode, setName,
    setSatGroupCode, setType, setNature, setLevel, setCurrency, setInitialBalanceRaw,
    suggestNextCodeForParent, onClose, onSave, isCurrencyLocked, currencyLockTitle,
    selectedParent, computedLevel, parentHasActivity, hasBlockedAffectableParent, trimmedCode,
    isDuplicateCode, isMaskInvalid, effectiveAffectable, isFinancialFieldsLocked,
    financialLockBadge, financialLockTitle, isNegativeInitBalBlocked, submitDisabledTitle,
    isSubmitDisabled, submitLock, showDiscardConfirm, setShowDiscardConfirm, isDirty,
    requestClose, invalidBalance
  };
}

export function AccountEditorModal(props: AccountEditorModalProps) {
  const estado = useEdicionDeCuenta(props);
  return <FormularioDeCuenta {...estado} />;
}
