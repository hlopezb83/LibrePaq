import React, { useState } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { readSearchParam } from '../../routerSearchSchemas';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useAjustesBackups } from './useAjustesBackups';
import { useAjustesEfirma } from './useAjustesEfirma';
import { useAjustesFiscalParams } from './useAjustesFiscalParams';
import { useFichaEmpresa } from './useFichaEmpresa';
import { useOperacionesEmpresa } from './useOperacionesEmpresa';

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
  const ficha = useFichaEmpresa(canEditFiscalConfig);
  const acciones = useOperacionesEmpresa(canEditFiscalConfig, canDeleteOrRestore && !isRoleResolving && !companiesLoading);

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
    ...ficha,
    ...acciones,
    ...efirma,
    currentYear,
    currentPeriod,
    ...fiscalParams,
    ...backups,
    toast
  };
}
