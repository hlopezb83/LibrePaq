import type React from 'react';
import type { AccountType, AccountWithBalance, Company } from '../../shared/types';
export { computeAccountEditorState } from './account-editor.rules';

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

interface AccountEditorActions {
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

interface AccountEditorGroupedProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  draftState: AccountEditorDraftState;
  context: AccountEditorContext;
  actions: AccountEditorActions;
}

type AccountEditorLegacyProps = Pick<AccountEditorGroupedProps, 'dialogRef' | 'isOpen'>
  & AccountEditorDraftState & AccountEditorContext & AccountEditorActions;

export type AccountEditorModalProps = AccountEditorGroupedProps | AccountEditorLegacyProps;

export function resolveAccountEditorProps(props: AccountEditorModalProps) {
  if ('draftState' in props) {
    const { dialogRef, isOpen, draftState, context, actions } = props;
    return { dialogRef, isOpen, draftState, context, actions };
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
