import { useRequestClose } from '../../hooks/useUnsavedChangesGuard';
import { useEffect, useRef, useState } from 'react';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import {
  computeAccountEditorState,
  type AccountEditorModalProps
} from './account-editor.types';
import { FormularioDeCuenta } from './FormularioDeCuenta';

export type { AccountEditorModalProps };

export function useEdicionDeCuenta(props: AccountEditorModalProps) {
  const { dialogRef, isOpen } = props;
  const { draftState, context, actions } = 'draftState' in props
    ? props
    : { draftState: props, context: props, actions: props };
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
  const edicion = computeAccountEditorState({ draftState, context, hasSetCurrency: Boolean(setCurrency) });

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
  const requestClose = useRequestClose(isSaving, isDirty, setShowDiscardConfirm, onClose);

  return {
    dialogRef, isOpen, editingAccountId, isAffectable, formError, parentCode, code, name,
    satGroupCode, type, nature, currency, initialBalanceRaw, activeCompany, currentYear,
    parentAccounts, accounts, isSaving, setIsAffectable, setParentCode, setCode, setName,
    setSatGroupCode, setType, setNature, setLevel, setCurrency, setInitialBalanceRaw,
    suggestNextCodeForParent, onClose, onSave, ...edicion, submitLock, showDiscardConfirm,
    setShowDiscardConfirm, isDirty, requestClose
  };
}

export function AccountEditorModal(props: AccountEditorModalProps) {
  const estado = useEdicionDeCuenta(props);
  return <FormularioDeCuenta {...estado} />;
}
