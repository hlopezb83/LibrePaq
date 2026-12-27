import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { readSearchParam } from '../../routerSearchSchemas';
import { useCompany } from '../../context/CompanyContext';
import { apiClient } from '../../lib/api-client';
import { useToast } from '../../context/ToastContext';
import type { DiotTipoOperacion } from '../../shared/types/fiscal-annual.types';
import { PARTNER_ALLOWED_FISCAL_TABS, type FiscalBancosTabId } from './FiscalBancosTabBar';
import { useBancosTabState } from './useBancosTabState';
import { useDiotTabState } from './useDiotTabState';

const TAB_ALIASES: Record<string, FiscalBancosTabId> = {
  CONCILIACION: 'CONCILIACION',
  BANCOS: 'CONCILIACION',
  DIOT: 'DIOT',
  PADRON_RFC: 'PADRON_RFC',
  PADRON: 'PADRON_RFC',
  '69B': 'PADRON_RFC',
  ACTIVOS_FIJOS: 'ACTIVOS_FIJOS',
  ACTIVOS: 'ACTIVOS_FIJOS',
  PAPEL_DIA_17: 'PAPEL_DIA_17',
  DIA17: 'PAPEL_DIA_17',
  CXC_CXP: 'CXC_CXP',
  CXC: 'CXC_CXP',
  NOMINA_IMSS: 'NOMINA_IMSS',
  NOMINA: 'NOMINA_IMSS',
  INVENTARIO_COSTO: 'INVENTARIO_COSTO',
  INVENTARIO: 'INVENTARIO_COSTO'
};

export function resolveFiscalBancosTab(raw: unknown): FiscalBancosTabId | null {
  if (typeof raw !== 'string') return null;
  return TAB_ALIASES[raw.trim().toUpperCase()] ?? null;
}

export function resolveEffectiveFiscalTab(
  tab: FiscalBancosTabId,
  isPartnerReadOnly: boolean
): FiscalBancosTabId {
  if (isPartnerReadOnly && !PARTNER_ALLOWED_FISCAL_TABS.has(tab)) {
    return 'CXC_CXP';
  }
  return tab;
}

export function useDiotBancosManager() {
  const { activeCompany, activeCompanyId, isReadOnlyClient, isReadOnlySupportMode, actorId, effectiveCompanyRole } = useCompany();
  const isReadOnly = isReadOnlyClient || isReadOnlySupportMode;
  const currentYear = activeCompany?.currentYear;
  const currentPeriod = activeCompany?.currentPeriod;
  const toast = useToast();

  const navigate = useNavigate();
  const [classifySupplierRequest, setClassifySupplierRequest] = useState<{
    rfc: string;
    nombre?: string;
    tipoTercero?: '04' | '05' | '15';
    tipoOperacion?: DiotTipoOperacion;
  } | null>(null);

  const localBank = useRouterState({
    select: (s) => readSearchParam(s.location.search, 'consultaBanco')
  });
  const urlTab = useRouterState({
    select: (s) => readSearchParam(s.location.search, 'tab')
  });

  const [activeTabState, setActiveTabState] = useState<FiscalBancosTabId>(() => {
    const fromRouter = resolveFiscalBancosTab(urlTab);
    if (fromRouter) return fromRouter;
    if (typeof window !== 'undefined' && window.location.search) {
      const fromUrl = resolveFiscalBancosTab(new URLSearchParams(window.location.search).get('tab'));
      if (fromUrl) return fromUrl;
    }
    return isReadOnlyClient ? 'CXC_CXP' : 'CONCILIACION';
  });

  const activeTab = resolveEffectiveFiscalTab(activeTabState, isReadOnlyClient);

  useEffect(() => {
    const next = resolveFiscalBancosTab(urlTab);
    if (next) setActiveTabState(resolveEffectiveFiscalTab(next, isReadOnlyClient));
  }, [urlTab, isReadOnlyClient]);

  const setActiveTab = useCallback(
    (nextTab: FiscalBancosTabId) => {
      const safeTab = resolveEffectiveFiscalTab(nextTab, isReadOnlyClient);
      setActiveTabState(safeTab);
      void navigate({
        to: '/fiscal-bancos',
        search: (prev) => ({ ...prev, tab: safeTab }),
        replace: true
      });
    },
    [navigate, isReadOnlyClient]
  );

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getAccounts(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });

  const { data: periodLock } = useQuery({
    queryKey: ['period-lock', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId && currentYear && currentPeriod)
  });
  const isPeriodLocked = Boolean(periodLock?.isLocked);

  const bancos = useBancosTabState({
    actorId, role: effectiveCompanyRole,
    activeCompanyId,
    currentYear,
    currentPeriod,
    accounts,
    isPeriodLocked,
    isReadOnlyClient: isReadOnly,
    enabled: activeTab === 'CONCILIACION' && !isReadOnlyClient && !localBank
  });

  const diot = useDiotTabState({
    activeCompanyId,
    currentYear,
    currentPeriod,
    enabled: activeTab === 'DIOT' && !isReadOnlyClient
  });

  return {
    activeCompany,
    activeCompanyId,
    currentYear,
    currentPeriod,
    toast,
    activeTab,
    setActiveTab,
    classifySupplierRequest,
    setClassifySupplierRequest,
    accounts,
    isPeriodLocked,
    isPartnerPortal: isReadOnlyClient,
    isReadOnlyClient: isReadOnly,
    isReadOnlySupportMode,
    localBank,
    ...bancos,
    ...diot
  };
}
