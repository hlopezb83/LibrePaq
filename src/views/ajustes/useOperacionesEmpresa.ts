import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';

export function useOperacionesEmpresa(canEditFiscalConfig: boolean, canDeleteCompany: boolean) {
  const { companies, activeCompany, activeCompanyId, setActiveCompanyId } = useCompany();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [confirmDeleteCompany, setConfirmDeleteCompany] = useState(false);
  const deleteCompanyLock = useSubmitLock();
  const periodLockSubmitLock = useSubmitLock();

  const rawDeleteCompanyMutation = useMutation({
    mutationFn: async (companyId: string) => {
      if (!canDeleteCompany || !companies.some(company => company.id === companyId)) {
        throw new Error('No se puede eliminar esta empresa desde el directorio actual.');
      }
      const result = await apiClient.deleteCompany(companyId);
      if (result?.deleted !== true) throw new Error('No se confirmó la eliminación de la empresa.');
      return result;
    },
    onSuccess: (_data, deletedCompanyId) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies() });
      invalidateAccountingQueries(queryClient, deletedCompanyId);
      const remaining = companies.filter((c) => c.id !== deletedCompanyId);
      if (deletedCompanyId === activeCompanyId && remaining[0]) {
        setActiveCompanyId(remaining[0].id);
      }
      setConfirmDeleteCompany(false);
      toast.warning('Empresa eliminada del sistema');
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo eliminar la empresa.'));
    }
  });

  const deleteCompanyMutation = React.useMemo(
    () => ({
      ...rawDeleteCompanyMutation,
      mutate: (companyId: string, options?: Parameters<typeof rawDeleteCompanyMutation.mutate>[1]) => {
        if (!deleteCompanyLock.tryAcquire()) return;
        rawDeleteCompanyMutation.mutate(companyId, {
          ...options,
          onSettled: (...args) => {
            deleteCompanyLock.release();
            options?.onSettled?.(...args);
          }
        });
      },
      mutateAsync: (companyId: string, options?: Parameters<typeof rawDeleteCompanyMutation.mutateAsync>[1]) =>
        deleteCompanyLock.runLocked(() => rawDeleteCompanyMutation.mutateAsync(companyId, options))
    }),
    [rawDeleteCompanyMutation, deleteCompanyLock]
  );

  // Candado Fiscal
  const { data: periodLock } = useQuery({
    queryKey: queryKeys.periodLock(
      activeCompanyId,
      activeCompany?.currentYear,
      activeCompany?.currentPeriod
    ),
    queryFn: () =>
      activeCompany
        ? apiClient.getPeriodLock(
            activeCompany.id,
            activeCompany.currentYear,
            activeCompany.currentPeriod
          )
        : null,
    enabled: Boolean(activeCompany)
  });

  const rawTogglePeriodLockMutation = useMutation({
    mutationFn: async (isLocked: boolean) => {
      if (!canEditFiscalConfig) throw new Error('Solo un Contador o Socio puede modificar el candado fiscal.');
      if (!activeCompany) return;
      return apiClient.setPeriodLock({
        companyId: activeCompany.id,
        ejercicio: activeCompany.currentYear,
        periodo: activeCompany.currentPeriod,
        isLocked,
        notes: 'Modificado desde Ajustes y Configuración'
      });
    },
    onSuccess: (result) => {
      if (result) {
        toast.info(
          result.isLocked
            ? `Periodo P${String(result.periodo).padStart(2, '0')}/${result.ejercicio} BLOQUEADO contra cambios`
            : `Periodo P${String(result.periodo).padStart(2, '0')}/${result.ejercicio} ABIERTO para captura contable`
        );
        void queryClient.invalidateQueries({
          queryKey: queryKeys.periodLocksRoot(result.companyId || activeCompanyId)
        });
      }
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo actualizar el candado fiscal.'));
    }
  });

  const togglePeriodLockMutation = React.useMemo(
    () => ({
      ...rawTogglePeriodLockMutation,
      mutate: (isLocked: boolean, options?: Parameters<typeof rawTogglePeriodLockMutation.mutate>[1]) => {
        if (!periodLockSubmitLock.tryAcquire()) return;
        rawTogglePeriodLockMutation.mutate(isLocked, {
          ...options,
          onSettled: (...args) => {
            periodLockSubmitLock.release();
            options?.onSettled?.(...args);
          }
        });
      },
      mutateAsync: (isLocked: boolean, options?: Parameters<typeof rawTogglePeriodLockMutation.mutateAsync>[1]) =>
        periodLockSubmitLock.runLocked(() => rawTogglePeriodLockMutation.mutateAsync(isLocked, options))
    }),
    [rawTogglePeriodLockMutation, periodLockSubmitLock]
  );
  return {
    confirmDeleteCompany,
    setConfirmDeleteCompany,
    deleteCompanyMutation,
    periodLock,
    togglePeriodLockMutation,
  };
}
