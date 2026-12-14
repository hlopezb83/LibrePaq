import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { queryKeys } from '../../lib/query-keys';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { exportCatalogoCsv } from '../../lib/services/catalogo-csv.service';
import { useCatalogoFilters } from './useCatalogoFilters';
import { useCatalogoReplaceEligibility } from '../../hooks/useCatalogoReplaceGuard';
import { useBorradorCuenta } from './useBorradorCuenta';
import { useArchivoCatalogo } from './useArchivoCatalogo';

export function useCatalogoManager() {
  const { activeCompany, activeCompanyId, isReadOnlySupportMode, isReadOnlyClient: rawReadOnlyClient } = useCompany();
  const isReadOnlyClient = Boolean(isReadOnlySupportMode || rawReadOnlyClient);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const currentYear = activeCompany?.currentYear;
  const currentPeriod = activeCompany?.currentPeriod;
  useEffect(() => { setConfirmDeleteId(null); }, [activeCompanyId]);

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
  const editor = useBorradorCuenta(activeCompanyId, accounts, isWriteBlocked, isReadOnlyClient);
  const archivo = useArchivoCatalogo(activeCompanyId, accounts, canReplaceBaseCatalog, isWriteBlocked);

  const deleteAccountMutation = useMutation({
    mutationFn: (id: string) => {
      if (isWriteBlocked) {
        throw new Error(
          isReadOnlyClient
            ? 'Acceso de solo lectura: no se pueden eliminar cuentas contables.'
            : 'El periodo contable está bloqueado ante el SAT.'
        );
      }
      if (!accounts.some(a => a.id === id && a.companyId === activeCompanyId)) {
        throw new Error('La cuenta ya no pertenece al catálogo activo.');
      }
      return apiClient.deleteAccount(id);
    },
    onSuccess: (res) => {
      setConfirmDeleteId(null);
      if (res?.deleted !== true) {
        const meta = res ?? {};
        if ('hasInitialBalance' in meta && meta.hasInitialBalance) {
          toast.error('No se puede eliminar la cuenta', 'Esta cuenta tiene saldo inicial distinto de $0.00.');
          return;
        }
        if (meta.hasMovements) {
          toast.error('No se puede eliminar la cuenta', 'Esta cuenta tiene pólizas o movimientos contables previos registrados.');
          return;
        }
        if ('hasChildren' in meta && meta.hasChildren) {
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

  const parentAccounts = accounts.filter((a) => !a.isAffectable || a.level <= 3);

  return {
    activeCompany, activeCompanyId, currentYear, currentPeriod,
    isPeriodLocked, isJanLocked, isReadOnlyClient, isWriteBlocked,
    accounts, isLoading, isError, error, refetch, parentAccounts, ...filters,
    ...editor, ...archivo, confirmDeleteId, setConfirmDeleteId, deleteAccountMutation,
    deletingAccountId: deleteAccountMutation.isPending ? (deleteAccountMutation.variables ?? null) : null,
    handleExportCsv, canReplaceBaseCatalog, isCheckingEligibility, hasEligibilityError
  };
}
