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
