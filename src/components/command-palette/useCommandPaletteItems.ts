import { useMemo } from 'react';
import { Building2 } from 'lucide-react';
import { MESES_SAT } from '../../shared/sat-constants';
import type { AccountWithBalance, Company, Poliza } from '../../shared/types';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';
import { filterNavItemsForRole } from '../shell/AppShellSidebar';
import { getQuickActionItems } from './commandPaletteQuickActions';
import { FlattenedItem, normalizeText, type CommandPaletteNavItem } from './commandPaletteTypes';
import { useResultadosContables } from './useResultadosContables';

export type { FlattenedItem, CommandPaletteNavItem };
export { normalizeText };

export interface UseCommandPaletteItemsProps {
  query: string;
  navItems: CommandPaletteNavItem[];
  accounts: AccountWithBalance[];
  companies?: Company[];
  activeCompany?: Company | null;
  polizas?: Poliza[];
  onSelectRoute: (to: string) => void;
  onSelectAccount: (accountId: string) => void;
  onSelectCompany?: (companyId: string) => void;
  onSelectPeriod?: (year: number, period: number) => void;
  onOpenCompanySwitcher?: () => void;
  onOpenNewCompanyWizard?: () => void;
  onOpenDeliverables?: () => void;
  isReadOnlyClient?: boolean;
  isOwner?: boolean;
  isWorkspaceEmpty?: boolean;
  effectiveCompanyRole?: DespachoRole | 'OWNER' | null;
}

export function useCommandPaletteItems({
  query,
  navItems,
  accounts,
  companies = [],
  activeCompany = null,
  polizas = [],
  onSelectRoute,
  onSelectAccount,
  onSelectCompany,
  onSelectPeriod,
  onOpenCompanySwitcher,
  onOpenNewCompanyWizard,
  onOpenDeliverables,
  isReadOnlyClient = false,
  isOwner = false,
  isWorkspaceEmpty = false,
  effectiveCompanyRole = null
}: UseCommandPaletteItemsProps) {
  const quickActions = useMemo<FlattenedItem[]>(() => {
    return getQuickActionItems(
      query,
      onSelectRoute,
      onOpenCompanySwitcher,
      onOpenNewCompanyWizard,
      onOpenDeliverables,
      { isReadOnlyClient, isOwner, isWorkspaceEmpty }
    );
  }, [
    query,
    onSelectRoute,
    onOpenCompanySwitcher,
    onOpenNewCompanyWizard,
    onOpenDeliverables,
    isReadOnlyClient,
    isOwner,
    isWorkspaceEmpty
  ]);

  const filteredCompanies = useMemo<FlattenedItem[]>(() => {
    if (isOwner || isWorkspaceEmpty) return [];
    const q = normalizeText(query);
    const isSearchingCompany =
      q.includes('empresa') ||
      q.includes('rfc') ||
      q.includes('razon') ||
      q.includes('compan') ||
      companies.some(
        (c) => normalizeText(c.name).includes(q) || normalizeText(c.rfc).includes(q)
      );

    if (!q && companies.length <= 1) return [];
    if (!isSearchingCompany && q) return [];

    return companies
      .filter((c) => {
        if (!q) return true;
        return normalizeText(c.name).includes(q) || normalizeText(c.rfc).includes(q);
      })
      .map((comp) => {
        const isCurrent = comp.id === activeCompany?.id;
        const mesObj = MESES_SAT.find((m) => m.periodo === comp.currentPeriod);
        const periodoNombre = mesObj?.nombre || `P${comp.currentPeriod}`;
        return {
          id: `comp-${comp.id}`,
          category: 'COMPANIES' as const,
          categoryTitle: 'Empresas Registradas (Multi-RFC)',
          title: comp.name,
          subtitle: `RFC: ${comp.rfc} • ${periodoNombre} ${comp.currentYear}`,
          badge: isCurrent ? 'Empresa Activa' : 'Cambiar a esta Empresa',
          badgeClass: isCurrent
            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
            : 'bg-blue-100 text-blue-800 border-blue-200',
          icon: Building2,
          action: () => {
            if (onSelectCompany) {
              onSelectCompany(comp.id);
            }
          }
        };
      });
  }, [companies, activeCompany, query, onSelectCompany, isOwner, isWorkspaceEmpty]);

  const filteredNav = useMemo<FlattenedItem[]>(() => {
    if (isWorkspaceEmpty) return [];
    const allowedNav = filterNavItemsForRole(navItems, isReadOnlyClient, isOwner, effectiveCompanyRole);
    const q = normalizeText(query);
    const matching = !q
      ? allowedNav
      : allowedNav.filter(
          (n) =>
            normalizeText(n.label).includes(q) ||
            normalizeText(n.sublabel).includes(q) ||
            normalizeText(n.shortcut).includes(q)
        );

    return matching.map((item) => ({
      id: `nav-${item.to}`,
      category: 'MODULES' as const,
      categoryTitle: 'Módulos del Sistema',
      title: item.label,
      subtitle: item.sublabel,
      shortcut: item.shortcut,
      icon: item.icon,
      action: () => onSelectRoute(item.to)
    }));
  }, [navItems, query, onSelectRoute, isWorkspaceEmpty, isReadOnlyClient, isOwner, effectiveCompanyRole]);

  const { filteredPeriods, filteredPolizas, filteredAccounts } = useResultadosContables({
    query, accounts, polizas, activeCompany, isReadOnlyClient, isOwner, isWorkspaceEmpty,
    onSelectRoute, onSelectAccount, onSelectPeriod
  });

  const flattenedItems = useMemo<FlattenedItem[]>(() => {
    return [
      ...quickActions,
      ...filteredCompanies,
      ...filteredNav,
      ...filteredPeriods,
      ...filteredPolizas,
      ...filteredAccounts
    ];
  }, [
    quickActions,
    filteredCompanies,
    filteredNav,
    filteredPeriods,
    filteredPolizas,
    filteredAccounts
  ]);

  return flattenedItems;
}
