import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouterState } from '@tanstack/react-router';
import { readSearchParam } from '../../routerSearchSchemas';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { validateRfcModulo11 } from '../../shared/accounting-engine';
import { useAjustesBackups } from './useAjustesBackups';
import { useAjustesEfirma } from './useAjustesEfirma';
import { useAjustesFiscalParams } from './useAjustesFiscalParams';

export type AjustesTab = 'directorio' | 'empresa' | 'efirma' | 'fiscal' | 'respaldos' | 'atajos' | 'equipo' | 'integraciones';

const VALID_AJUSTES_TABS: readonly AjustesTab[] = [
  'directorio',
  'empresa',
  'efirma',
  'fiscal',
  'respaldos',
  'atajos',
  'equipo',
  'integraciones'
];

function resolveAjustesTab(raw: unknown): AjustesTab | null {
  if (typeof raw !== 'string') return null;
  const tab = raw.toLowerCase() as AjustesTab;
  return VALID_AJUSTES_TABS.includes(tab) ? tab : null;
}

export function useAjustesState() {
  const {
    companies,
    activeCompany,
    activeCompanyId,
    setActiveCompanyId,
    isLoading: companiesLoading,
    isRoleResolving,
    isReadOnlySupportMode,
    isReadOnlyClient,
    effectiveCompanyRole
  } = useCompany();
  const isReadOnly = isReadOnlySupportMode || isReadOnlyClient;
  const canEditFiscalConfig =
    !isReadOnly &&
    (effectiveCompanyRole === 'OWNER' ||
      effectiveCompanyRole === 'SOCIO' ||
      effectiveCompanyRole === 'CONTADOR');
  const canDeleteOrRestore =
    !isReadOnly && (effectiveCompanyRole === 'OWNER' || effectiveCompanyRole === 'SOCIO');
  const canWriteAccounts =
    !isReadOnly && effectiveCompanyRole !== 'CLIENTE_LECTURA' && effectiveCompanyRole !== null;
  const queryClient = useQueryClient();
  const toast = useToast();

  const urlTab = useRouterState({
    select: (s) => readSearchParam(s.location.search, 'tab')
  });

  const [activeTab, setActiveTab] = useState<AjustesTab>(() => {
    const fromRouter = resolveAjustesTab(urlTab);
    if (fromRouter) return fromRouter;
    if (typeof window !== 'undefined' && window.location.search) {
      const fromUrl = resolveAjustesTab(new URLSearchParams(window.location.search).get('tab'));
      if (fromUrl) return fromUrl;
    }
    return 'directorio';
  });

  React.useEffect(() => {
    const next = resolveAjustesTab(urlTab);
    if (next) setActiveTab(next);
  }, [urlTab]);

  // Tab 1: Empresa
  const [compName, setCompName] = useState(activeCompany?.name ?? '');
  const [compRfc, setCompRfc] = useState(activeCompany?.rfc ?? '');
  const [compRegimen, setCompRegimen] = useState(
    activeCompany?.regimenFiscal ?? '601 - General de Ley Personas Morales'
  );
  const [compCp, setCompCp] = useState(activeCompany?.codigoPostal ?? '64000');
  const [compMask, setCompMask] = useState(activeCompany?.maskFormat ?? 'XXX-XX-XXX');

  React.useEffect(() => {
    if (activeCompany) {
      setCompName(activeCompany.name);
      setCompRfc(activeCompany.rfc);
      setCompRegimen(activeCompany.regimenFiscal);
      setCompCp(activeCompany.codigoPostal);
      setCompMask(activeCompany.maskFormat || 'XXX-XX-XXX');
    }
  }, [activeCompany]);

  const rfcClean = compRfc.trim().toUpperCase();
  const isPersonaMoral = rfcClean.length === 12;
  const isPersonaFisica = rfcClean.length === 13;
  const isRfcValid =
    (isPersonaMoral && /^[A-Z&Ñ]{3}[0-9]{6}[A-Z0-9]{3}$/.test(rfcClean)) ||
    (isPersonaFisica && /^[A-Z&Ñ]{4}[0-9]{6}[A-Z0-9]{3}$/.test(rfcClean));
  const isCpValid = /^\d{5}$/.test(compCp.trim());

  const isCompanyDirty = Boolean(
    activeCompany &&
      (compName.trim() !== activeCompany.name ||
        rfcClean !== activeCompany.rfc ||
        compRegimen.trim() !== activeCompany.regimenFiscal ||
        compCp.trim() !== activeCompany.codigoPostal)
  );

  const resetCompanyForm = () => {
    if (!activeCompany) return;
    setCompName(activeCompany.name);
    setCompRfc(activeCompany.rfc);
    setCompRegimen(activeCompany.regimenFiscal);
    setCompCp(activeCompany.codigoPostal);
    setCompMask(activeCompany.maskFormat || 'XXX-XX-XXX');
  };

  const rfcModulo11 = React.useMemo(() => {
    if (!rfcClean) return null;
    return validateRfcModulo11(rfcClean);
  }, [rfcClean]);

  const updateCompanyMutation = useMutation({
    mutationFn: async () => {
      if (!canEditFiscalConfig) throw new Error('Solo un Contador o Socio puede modificar los datos fiscales.');
      if (!activeCompanyId) throw new Error('No hay empresa activa seleccionada');
      if (!isRfcValid) {
        throw new Error(
          'El RFC no cumple la estructura oficial del SAT (12 caracteres para Moral, 13 para Física).'
        );
      }
      if (!isCpValid) {
        throw new Error('El Código Postal Fiscal (CSF) debe contener exactamente 5 dígitos.');
      }
      return apiClient.updateCompany(activeCompanyId, {
        name: compName.trim(),
        rfc: rfcClean,
        regimenFiscal: compRegimen.trim(),
        codigoPostal: compCp.trim()
      });
    },
    onSuccess: (updated) => {
      toast.success(`Datos de ${updated.name} guardados correctamente`);
      void queryClient.invalidateQueries({ queryKey: queryKeys.companies() });
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo actualizar la empresa.'));
    }
  });

  const [confirmDeleteCompany, setConfirmDeleteCompany] = useState(false);
  const deleteCompanyLock = useSubmitLock();
  const periodLockSubmitLock = useSubmitLock();

  const rawDeleteCompanyMutation = useMutation({
    mutationFn: (companyId: string) => apiClient.deleteCompany(companyId),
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

  // Tab 2: e.firma
  const efirma = useAjustesEfirma(activeCompanyId);

  // Tab 3: Parámetros Fiscales
  const currentYear = activeCompany?.currentYear ?? 2026;
  const currentPeriod = activeCompany?.currentPeriod ?? 10;
  const fiscalParams = useAjustesFiscalParams(
    activeCompanyId,
    currentYear,
    currentPeriod,
    canEditFiscalConfig,
    toast
  );

  // Tab 4: Respaldos delegados (solo activa las consultas cuando la pestaña está visible)
  const backups = useAjustesBackups(activeCompany, activeCompanyId, {
    isTabActive: activeTab === 'respaldos'
  });

  return {
    companies,
    companiesLoading,
    isRoleResolving,
    isReadOnlySupportMode,
    isReadOnlyClient,
    effectiveCompanyRole,
    canEditFiscalConfig,
    canDeleteOrRestore,
    canWriteAccounts,
    activeCompany,
    activeCompanyId,
    setActiveCompanyId,
    activeTab,
    setActiveTab,
    compName,
    setCompName,
    compRfc,
    setCompRfc,
    compRegimen,
    setCompRegimen,
    compCp,
    setCompCp,
    compMask,
    isRfcValid,
    isCpValid,
    isCompanyDirty,
    resetCompanyForm,
    isPersonaMoral,
    rfcModulo11,
    updateCompanyMutation,
    confirmDeleteCompany,
    setConfirmDeleteCompany,
    deleteCompanyMutation,
    periodLock,
    togglePeriodLockMutation,
    ...efirma,
    currentYear,
    currentPeriod,
    ...fiscalParams,
    ...backups,
    toast
  };
}
