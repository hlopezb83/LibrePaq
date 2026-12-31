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
