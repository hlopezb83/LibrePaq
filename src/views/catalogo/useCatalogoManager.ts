import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { queryKeys } from '../../lib/query-keys';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { AccountType, AccountWithBalance } from '../../shared/types';
import {
  buildCatalogoImportPreview,
  confirmImportCatalogoRows,
  exportCatalogoCsv,
  type CatalogoCsvImportPreview
} from '../../lib/services/catalogo-csv.service';
import { suggestNextCodeForParent } from './catalogoHierarchy';
import {
  buildCreateCatalogoAccountPayload,
  buildUpdateCatalogoAccountPayload
} from './catalogoAccountPayload';
import { useCatalogoFilters } from './useCatalogoFilters';
import { useCatalogoReplaceEligibility } from '../../hooks/useCatalogoReplaceGuard';

export function useCatalogoManager() {
  const { activeCompany, activeCompanyId, isReadOnlySupportMode, isReadOnlyClient: rawReadOnlyClient } = useCompany();
  const isReadOnlyClient = Boolean(isReadOnlySupportMode || rawReadOnlyClient);
  const queryClient = useQueryClient();
  const toast = useToast();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const csvImportRef = useRef<HTMLInputElement>(null);

  const currentYear = activeCompany?.currentYear;
  const currentPeriod = activeCompany?.currentPeriod;

  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [csvPreview, setCsvPreview] = useState<CatalogoCsvImportPreview | null>(null);
  const [importSource, setImportSource] = useState<{ fileName: string; text: string } | null>(null);
  const [bnBalanceField, setBnBalanceField] = useState<'SaldoIni' | 'SaldoFin'>('SaldoIni');
  const [replaceBaseCatalog, setReplaceBaseCatalog] = useState(false);
  const [isImportingCsv, setIsImportingCsv] = useState(false);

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
  const parsedInitialBalance = Number.parseFloat(initialBalanceRaw);
  const initialBalance = Number.isFinite(parsedInitialBalance) ? parsedInitialBalance : 0;

  useEffect(() => {
    setFormError(null);
    setConfirmDeleteId(null);
    setEditingAccountId(null);
    setIsEditorOpen(false);
    setCsvPreview(null);
  }, [activeCompanyId]);

  const { data: accounts = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: queryKeys.accounts(activeCompanyId, currentYear, currentPeriod),
    queryFn: () => apiClient.getAccounts(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });

  const { canReplaceBaseCatalog, isCheckingEligibility, hasEligibilityError } = useCatalogoReplaceEligibility({
    activeCompanyId,
    currentYear,
    accounts
  });

  const { data: periodLock } = useQuery({
    queryKey: queryKeys.periodLock(activeCompanyId, currentYear, currentPeriod),
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId && currentYear && currentPeriod)
  });

  const { data: janPeriodLock } = useQuery({
    queryKey: queryKeys.periodLock(activeCompanyId, currentYear, 1),
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear, 1),
    enabled: Boolean(activeCompanyId && currentYear && currentPeriod !== 1)
  });

  const isPeriodLocked = Boolean(periodLock?.isLocked);
  const isJanLocked = currentPeriod === 1 ? isPeriodLocked : Boolean(janPeriodLock?.isLocked);
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;

  const filters = useCatalogoFilters(accounts, activeCompanyId);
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
        'El catálogo SAT soporta hasta nivel 4; no es posible crear subcuentas bajo una cuenta N4.'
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
      const input = {
        editingAccountId, companyId: activeCompanyId, code, name, parentCode,
        type, nature, level, isAffectable, satGroupCode, currency, initialBalance
      };
      if (editingAccountId) {
        return apiClient.updateAccount(editingAccountId, buildUpdateCatalogoAccountPayload(input));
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

  const deleteAccountMutation = useMutation({
    mutationFn: (id: string) => {
      if (isWriteBlocked) {
        throw new Error(
          isReadOnlyClient
            ? 'Acceso de solo lectura: no se pueden eliminar cuentas contables.'
            : 'El periodo contable está bloqueado ante el SAT.'
        );
      }
      return apiClient.deleteAccount(id);
    },
    onSuccess: (res) => {
      setConfirmDeleteId(null);
      if (res && typeof res === 'object' && 'deleted' in res && !res.deleted) {
        const meta = res as { hasMovements?: boolean; hasChildren?: boolean; hasInitialBalance?: boolean };
        if (meta.hasInitialBalance) {
          toast.error('No se puede eliminar la cuenta', 'Esta cuenta tiene saldo inicial distinto de $0.00.');
          return;
        }
        if (meta.hasMovements) {
          toast.error('No se puede eliminar la cuenta', 'Esta cuenta tiene pólizas o movimientos contables previos registrados.');
          return;
        }
        if (meta.hasChildren) {
          toast.error('No se puede eliminar la cuenta', 'Elimina o reasigna primero las subcuentas dependientes.');
          return;
        }
        toast.error('Error al eliminar cuenta', 'No fue posible eliminar la cuenta contable.');
        return;
      }
      invalidatePolizaRelatedQueries(queryClient, activeCompanyId);
      toast.success('Cuenta contable eliminada correctamente');
    },
    onError: (err: unknown) => {
      setConfirmDeleteId(null);
      toast.error('Error al eliminar cuenta', toFriendlyErrorMessage(err, 'No fue posible eliminar la cuenta contable.'));
    }
  });

  const handleExportCsv = () => {
    exportCatalogoCsv(
      filters.filteredAccounts,
      activeCompany?.rfc || activeCompanyId,
      currentYear,
      currentPeriod
    );
    toast.success(
      'Catálogo Exportado',
      `${filters.filteredAccounts.length} cuenta${filters.filteredAccounts.length === 1 ? '' : 's'} exportadas a CSV.`
    );
  };

  const handleImportAccountsCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isWriteBlocked) {
      e.target.value = '';
      return;
    }
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setImportSource({ fileName: file.name, text });
      setBnBalanceField('SaldoIni');
      setReplaceBaseCatalog(false);
      setCsvPreview(buildCatalogoImportPreview(file.name, text, accounts, { bnBalanceField: 'SaldoIni' }));
    } catch (err) {
      toast.error('Error al leer archivo de catálogo', toFriendlyErrorMessage(err, 'No fue posible leer el archivo seleccionado.'));
    } finally {
      e.target.value = '';
    }
  };

  const handleChangeBnBalanceField = (field: 'SaldoIni' | 'SaldoFin') => {
    setBnBalanceField(field);
    if (importSource) {
      setCsvPreview(buildCatalogoImportPreview(importSource.fileName, importSource.text, accounts, { bnBalanceField: field, replaceBaseCatalog }));
    }
  };

  const handleChangeReplaceBaseCatalog = (replace: boolean) => {
    const allowed = replace && canReplaceBaseCatalog;
    setReplaceBaseCatalog(allowed);
    if (importSource) {
      setCsvPreview(buildCatalogoImportPreview(importSource.fileName, importSource.text, accounts, { bnBalanceField, replaceBaseCatalog: allowed }));
    }
  };

  const handleConfirmImportCsv = async () => {
    if (!csvPreview || isImportingCsv || isWriteBlocked) return;
    try {
      setIsImportingCsv(true);
      await confirmImportCatalogoRows(csvPreview.allValidRows, activeCompanyId, queryClient, toast, {
        replaceBaseCatalog: replaceBaseCatalog && canReplaceBaseCatalog,
        existingAccounts: accounts
      });
      setCsvPreview(null);
      setImportSource(null);
    } catch (err) {
      toast.error('Error al importar cuentas', toFriendlyErrorMessage(err, 'No fue posible importar las cuentas contables.'));
    } finally {
      setIsImportingCsv(false);
    }
  };

  const parentAccounts = accounts.filter((a) => !a.isAffectable || a.level <= 3);

  return {
    activeCompany, activeCompanyId, currentYear, currentPeriod,
    isPeriodLocked, isJanLocked, isReadOnlyClient, isWriteBlocked, dialogRef, csvImportRef,
    accounts, isLoading, isError, error, refetch, parentAccounts, ...filters,
    formError, confirmDeleteId, setConfirmDeleteId,
    isEditorOpen, editingAccountId, editingIsAffectable, isAffectable, setIsAffectable,
    code, setCode, name, setName,
    parentCode, setParentCode, satGroupCode, setSatGroupCode,
    type, setType, nature, setNature, level, setLevel,
    currency, setCurrency,
    initialBalanceRaw, setInitialBalanceRaw,
    suggestNextCodeForParent: getNextCode,
    openCreateModal, openEditModal, openCreateSubaccountModal, closeEditorModal,
    saveAccountMutation, deleteAccountMutation,
    deletingAccountId: deleteAccountMutation.isPending ? (deleteAccountMutation.variables ?? null) : null,
    handleExportCsv, handleImportAccountsCsv,
    csvPreview, setCsvPreview, isImportingCsv, handleConfirmImportCsv,
    canReplaceBaseCatalog, isCheckingEligibility, hasEligibilityError, bnBalanceField, handleChangeBnBalanceField,
    replaceBaseCatalog, handleChangeReplaceBaseCatalog
  };
}
