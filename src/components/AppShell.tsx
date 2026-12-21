import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../context/CompanyContext';
import { MESES_SAT } from '../shared/sat-constants';
import { useToast } from '../context/ToastContext';
import type { Company } from '../shared/types';
import { getCompanyTheme } from './company-switcher/companyThemes';
import { useAuth, checkIsSuperAdmin } from '../context/AuthContext';
import { useSupportSession } from '../lib/support-impersonation';
import { readStorageItem, writeStorageItem } from '../lib/storage';
import { filterNavItemsForRole } from './shell/AppShellSidebar';
import { usePersonal605Mode, usePersonal605RouteGuard } from '../lib/regime-605-mode';
import { platformNavItems, companyNavItems, PERSONAL_605_NAV_ITEMS } from './shell/appShellNavItems';
import { showBridge } from '../lib/librecarga/configuracion';
import { useAppShellKeyboard } from './shell/useAppShellKeyboard';
import { parseNavTarget } from './shell/parseNavTarget';
import { useSupportModeExit } from './shell/useSupportModeExit';
import { useAppShellDocumentTitle } from './shell/useAppShellDocumentTitle';
import { useAppShellData } from './shell/useAppShellData';
import { useAccesosGlobales } from './useAccesosGlobales';
import { MarcoAplicacion } from './MarcoAplicacion';

export function useNavegacion({ children }: { children: React.ReactNode }) {
  const { workspace, renameWorkspace, companies, activeCompany, activeCompanyId, setActiveCompanyId, updatePeriod, isLoading: companiesLoading, isReadOnlySupportMode, isReadOnlyClient, effectiveCompanyRole, isRoleResolving } = useCompany();
  const activeYear = activeCompany?.currentYear;
  const activePeriod = activeCompany?.currentPeriod;
  const currentPath = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const {
    wizardDialogRef, switcherDialogRef, cmdDialogRef, cmdInputRef, shortcutsDialogRef, authDialogRef,
    cmdQuery, setCmdQuery, globalLedgerAccountId, openLedger, closeLedger, isCommandPaletteOpen,
    openCompanySwitcherModal, openShortcutsModal, openNewCompanyModal, openAuthModal,
    closeAllModals, openCommandPaletteModal, closeShortcutsModal, closeCommandPaletteModal, closeCompanySwitcherModal
  } = useAccesosGlobales(currentPath);
  const reopenDialogRef = useRef<HTMLDialogElement>(null);
  const [isReopenConfirmOpen, setIsReopenConfirmOpen] = useState(false);

  const { user, loading: authLoading, hasAdminAccess, platformRole, signOut } = useAuth();
  const supportSession = useSupportSession();
  const toast = useToast();

  const [lastSwitchedCompany, setLastSwitchedCompany] = useState<Company | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    return (
      (readStorageItem('librepaq_sidebar_collapsed') ??
        readStorageItem('libre_contpaq_sidebar_collapsed')) === 'true'
    );
  });


  const currentTheme = useMemo(
    () => (activeCompany ? getCompanyTheme(activeCompany.rfc) : getCompanyTheme('')),
    [activeCompany]
  );



  useEffect(() => { writeStorageItem('librepaq_sidebar_collapsed', String(sidebarCollapsed)); }, [sidebarCollapsed]);


  const isPublicPage = ['/landing', '/privacy', '/terms', '/reset-password'].includes(currentPath) || (!user && currentPath === '/');
  const { accounts, polizas, periodLock, pendingCfdisCount, unreconciledBankLinesCount, preLockCheck, togglePeriodLockMutation, togglePeriodLock } = useAppShellData({
    activeCompanyId, activeYear, activePeriod, isPublicPage, hasOpenedCmd: isCommandPaletteOpen, toast
  });
  const hasPlatformRole = hasAdminAccess || checkIsSuperAdmin(user);
  const isOwner = hasPlatformRole && !isReadOnlySupportMode;
  const { isPersonal605Active } = usePersonal605Mode(activeCompany);
  const showLibreCarga = showBridge(activeCompany, effectiveCompanyRole,
    hasPlatformRole || isReadOnlyClient || isReadOnlySupportMode || isRoleResolving || companiesLoading || authLoading
  );
  const adminNav = platformNavItems(platformRole, !!supportSession);
  const navItems = useMemo(
    () => filterNavItemsForRole(
      isOwner ? adminNav : isPersonal605Active ? PERSONAL_605_NAV_ITEMS : companyNavItems(showLibreCarga),
      isReadOnlyClient, isOwner, effectiveCompanyRole
    ),
    [isOwner, isReadOnlyClient, isPersonal605Active, effectiveCompanyRole, showLibreCarga, adminNav]
  );
  usePersonal605RouteGuard({ isPersonal605Active, isOwner, currentPath, onRedirect: () => void navigate({ to: '/', replace: true }) });
  const isWorkspaceEmpty = Boolean(user && !hasPlatformRole && !companiesLoading && companies.length === 0);
  const canTogglePeriodLock = !isReadOnlySupportMode && !isReadOnlyClient && (effectiveCompanyRole === 'OWNER' || effectiveCompanyRole === 'SOCIO' || effectiveCompanyRole === 'CONTADOR');

  const navigateToCompanies = useCallback(() => void navigate({ to: '/admin', search: { tab: 'companies' } }), [navigate]);

  const { isExitingSupport, handleExitSupportMode } = useSupportModeExit({
    supportSession, isReadOnlySupportMode, currentPath, authLoading, queryClient, navigateToCompanies
  });

  const navigateTarget = useCallback(
    (opts: { to: string; search?: Record<string, string> }) => {
      const parsed = parseNavTarget(opts.to);
      return navigate({ to: parsed.to, search: opts.search ?? parsed.search });
    },
    [navigate]
  );

  useEffect(() => {
    if (!authLoading && user && isOwner && currentPath === '/') void navigate({ to: '/admin' });
  }, [authLoading, user, isOwner, currentPath, navigate]);

  useAppShellDocumentTitle({
    currentPath, activeCompany, navItems, isOwner, user, isWorkspaceEmpty,
    onPathChange: useCallback(() => setMobileMenuOpen(false), [])
  });

  const stepPeriod = (delta: number) => {
    if (!activeCompany) return;
    const nextPeriod = Math.max(1, Math.min(13, activeCompany.currentPeriod + delta));
    if (nextPeriod !== activeCompany.currentPeriod) {
      updatePeriod(activeCompany.currentYear, nextPeriod);
      const nextMes = MESES_SAT.find((m) => m.periodo === nextPeriod)?.nombre || `P${nextPeriod}`;
      toast.info('Periodo contable actualizado', `${nextMes} ${activeCompany.currentYear}`, { id: 'active-period', duration: 2500 });
    }
  };

  useAppShellKeyboard({
    shortcutsDialogRef, cmdDialogRef, switcherDialogRef,
    openShortcutsModal, openCommandPaletteModal, openCompanySwitcherModal,
    closeShortcutsModal, closeCommandPaletteModal, closeCompanySwitcherModal, closeAllModals,
    setSidebarCollapsed, navItems, navigate: navigateTarget, stepPeriod,
    activeCompany, isOwner, isPublicPage,
    disableCommandPalette: isPublicPage || isWorkspaceEmpty,
    onEmptyModuleShortcut: (label) => toast.info(`Crea tu primera empresa o abre la Empresa Ejemplo para usar "${label}".`)
  });

  useEffect(() => {
    if (!authLoading && !user && !isPublicPage) {
      void navigate({ to: '/' });
    }
  }, [authLoading, user, isPublicPage, navigate]);

  const handleSignOut = useCallback(async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await signOut();
    } finally {
      setIsSigningOut(false);
    }
  }, [isSigningOut, signOut]);

  return {
    children, workspace, renameWorkspace, companies, activeCompany, activeCompanyId,
    setActiveCompanyId, updatePeriod, companiesLoading, isReadOnlySupportMode,
    isReadOnlyClient, effectiveCompanyRole, currentPath, wizardDialogRef, switcherDialogRef,
    cmdDialogRef, cmdInputRef, shortcutsDialogRef, authDialogRef, reopenDialogRef,
    isReopenConfirmOpen, setIsReopenConfirmOpen, user, supportSession, toast,
    lastSwitchedCompany, setLastSwitchedCompany, mobileMenuOpen, setMobileMenuOpen,
    isSigningOut, sidebarCollapsed, setSidebarCollapsed, cmdQuery, setCmdQuery,
    globalLedgerAccountId, openLedger, closeLedger, closeAllModals, currentTheme,
    openCompanySwitcherModal, openShortcutsModal, openNewCompanyModal, openAuthModal,
    openCommandPaletteModal, isPublicPage, accounts, polizas, periodLock, pendingCfdisCount,
    unreconciledBankLinesCount, preLockCheck, togglePeriodLockMutation, togglePeriodLock, isOwner, navItems,
    isWorkspaceEmpty, canTogglePeriodLock, isExitingSupport, handleExitSupportMode,
    navigateTarget, stepPeriod, handleSignOut
  };
}

export function AppShell(props: { children: React.ReactNode }) {
  const estado = useNavegacion(props);
  return <MarcoAplicacion {...estado} />;
}
