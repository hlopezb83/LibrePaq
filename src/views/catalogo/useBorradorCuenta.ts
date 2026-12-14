import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { AccountType, AccountWithBalance } from '../../shared/types';
import { suggestNextCodeForParent } from './catalogoHierarchy';
import { buildCreateCatalogoAccountPayload, buildUpdateCatalogoAccountPayload } from './catalogoAccountPayload';
import { parseSaldoInicial } from './account-editor.rules';

export function useBorradorCuenta(activeCompanyId: string, accounts: AccountWithBalance[],
  isWriteBlocked: boolean, isReadOnlyClient: boolean) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editingIsAffectable, setEditingIsAffectable] = useState(true);
  const [isAffectable, setIsAffectable] = useState(true);
  const [code, setCode] = useState('601-01-006');
  const [name, setName] = useState('');
  const [parentCode, setParentCode] = useState<string>('601-00-000');
  const [satGroupCode, setSatGroupCode] = useState('601.84');
  const [type, setType] = useState<AccountType>('GASTOS');
  const [nature, setNature] = useState<'DEUDORA' | 'ACREEDORA'>('DEUDORA');
  const [level, setLevel] = useState(3);
  const [currency, setCurrency] = useState<'MXN' | 'USD'>('MXN');
  const [initialBalanceRaw, setInitialBalanceRaw] = useState('0');

  useEffect(() => {
    setFormError(null);
    setEditingAccountId(null);
    setIsEditorOpen(false);
  }, [activeCompanyId]);

  const getNextCode = (pCode: string) => suggestNextCodeForParent(pCode, accounts);

  const focusAccountName = () => {
    requestAnimationFrame(() => {
      const el = document.getElementById('acc-name') as HTMLInputElement | null;
      el?.focus();
    });
  };

  const closeEditorModal = () => {
    setFormError(null);
    setIsEditorOpen(false);
  };

  const openCreateModal = () => {
    if (isWriteBlocked) return;
    setFormError(null);
    setEditingAccountId(null);
    setEditingIsAffectable(true);
    const defaultParentAcc =
      accounts.find((a) => a.code === '601-00-000') ??
      accounts.find((a) => !a.isAffectable && a.type === 'GASTOS') ??
      accounts.find((a) => !a.isAffectable) ??
      null;
    const defaultParent = defaultParentAcc?.code ?? '';
    setParentCode(defaultParent);
    setCode(defaultParent ? getNextCode(defaultParent) : suggestNextCodeForParent('', accounts));
    setName('');
    setSatGroupCode(defaultParentAcc?.satGroupCode || '601.84');
    setType(defaultParentAcc?.type || 'GASTOS');
    setNature(defaultParentAcc?.nature || 'DEUDORA');
    const nextLevel = defaultParentAcc ? Math.min(SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL, defaultParentAcc.level + 1) : 1;
    setLevel(nextLevel);
    setIsAffectable(nextLevel >= 3);
    setCurrency(defaultParentAcc?.currency === 'USD' ? 'USD' : 'MXN');
    setInitialBalanceRaw('0');
    setIsEditorOpen(true);
    focusAccountName();
  };

  const openEditModal = (acc: AccountWithBalance) => {
    if (isWriteBlocked) return;
    setFormError(null);
    setEditingAccountId(acc.id);
    setEditingIsAffectable(acc.isAffectable);
    setCode(acc.code);
    setName(acc.name);
    setParentCode(acc.parentCode || '');
    setSatGroupCode(acc.satGroupCode);
    setType(acc.type);
    setNature(acc.nature);
    setLevel(acc.level);
    setIsAffectable(acc.isAffectable);
    setCurrency(acc.currency === 'USD' ? 'USD' : 'MXN');
    setInitialBalanceRaw(String(acc.initialBalance ?? 0));
    setIsEditorOpen(true);
    focusAccountName();
  };

  const openCreateSubaccountModal = (parentAcc: AccountWithBalance) => {
    if (isWriteBlocked) return;
    if (parentAcc.level >= SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL) {
      toast.info(
        'Nivel máximo alcanzado',
        `El catálogo admite hasta ${SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL} niveles. Selecciona una cuenta de nivel inferior para crear la subcuenta.`
      );
      return;
    }
    setFormError(null);
    setEditingAccountId(null);
    setEditingIsAffectable(true);
    setParentCode(parentAcc.code);
    setCode(getNextCode(parentAcc.code));
    setName('');
    setSatGroupCode(parentAcc.satGroupCode || '601.84');
    setType(parentAcc.type);
    setNature(parentAcc.nature);
    const nextLevel = Math.min(SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL, parentAcc.level + 1);
    setLevel(nextLevel);
    setIsAffectable(nextLevel >= 3);
    setCurrency(parentAcc.currency === 'USD' ? 'USD' : 'MXN');
    setInitialBalanceRaw('0');
    setIsEditorOpen(true);
    focusAccountName();
  };

  const saveAccountMutation = useMutation({
    mutationFn: async () => {
      if (isWriteBlocked) {
        throw new Error(
          isReadOnlyClient
            ? 'Acceso de solo lectura: no se pueden modificar cuentas contables.'
            : 'El periodo contable está bloqueado ante el SAT.'
        );
      }
      const initialBalance = parseSaldoInicial(initialBalanceRaw);
      if (initialBalance === null) throw new Error('Ingresa un saldo inicial válido.');
      const input = {
        editingAccountId, companyId: activeCompanyId, code, name, parentCode,
        type, nature, level, isAffectable, satGroupCode, currency, initialBalance
      };
      if (editingAccountId) {
        if (!accounts.some(a => a.id === editingAccountId && a.companyId === activeCompanyId)) {
          throw new Error('La cuenta ya no pertenece al catálogo activo.');
        }
        const result = await apiClient.updateAccount(editingAccountId, buildUpdateCatalogoAccountPayload(input));
        if (result?.updated !== true) throw new Error('No se pudo confirmar la actualización de la cuenta.');
        return result;
      }
      return apiClient.createAccount(buildCreateCatalogoAccountPayload(input));
    },
    onSuccess: () => {
      invalidatePolizaRelatedQueries(queryClient, activeCompanyId);
      closeEditorModal();
      toast.success(
        editingAccountId
          ? `Cuenta contable ${code} actualizada correctamente`
          : `Cuenta contable ${code} creada exitosamente`
      );
    },
    onError: (err: unknown) => {
      const msg = toFriendlyErrorMessage(err, 'No fue posible guardar la cuenta contable.');
      setFormError(msg);
      toast.error('Error al guardar cuenta', msg);
    }
  });

  return {
    dialogRef, formError, saveAccountMutation,
    isEditorOpen, editingAccountId, editingIsAffectable, isAffectable, setIsAffectable,
    code, setCode, name, setName,
    parentCode, setParentCode, satGroupCode, setSatGroupCode,
    type, setType, nature, setNature, level, setLevel,
    currency, setCurrency,
    initialBalanceRaw, setInitialBalanceRaw,
    suggestNextCodeForParent: getNextCode,
    openCreateModal, openEditModal, openCreateSubaccountModal, closeEditorModal,
  };
}
