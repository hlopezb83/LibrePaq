import { useEffect, useRef } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { readSearchParam } from '../../routerSearchSchemas';
import type { CommandPaletteNavItem } from '../command-palette/CommandPaletteModal';
import type { User } from '@supabase/supabase-js';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';
import { useAuth, checkIsSuperAdmin } from '../../context/AuthContext';
import { useSupportSession } from '../../lib/support-impersonation';
import { BarraLateral } from './BarraLateral';

export const PARTNER_PORTAL_ALLOWED_PATHS = new Set(['/', '/reportes', '/fiscal-bancos']);

export function filterNavItemsForRole(
  items: CommandPaletteNavItem[],
  isReadOnlyClient: boolean,
  isOwner = false,
  effectiveCompanyRole?: DespachoRole | 'OWNER' | null
): CommandPaletteNavItem[] {
  const canSeeDespacho = isOwner || !effectiveCompanyRole || effectiveCompanyRole === 'SOCIO' || effectiveCompanyRole === 'OWNER';
  const baseItems = canSeeDespacho ? items : items.filter((item) => item.to !== '/despacho');
  if (isOwner || !isReadOnlyClient) return baseItems;
  return baseItems
    .filter((item) => PARTNER_PORTAL_ALLOWED_PATHS.has(item.to))
    .map((item) =>
      item.to === '/fiscal-bancos'
        ? { ...item, label: 'Cartera y Día 17', sublabel: 'CxC / CxP y Cédula Día 17' }
        : item
    );
}

interface AppShellSidebarProps {
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (val: boolean | ((prev: boolean) => boolean)) => void;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: (val: boolean | ((prev: boolean) => boolean)) => void;
  currentPath: string;
  navItems: CommandPaletteNavItem[];
  onOpenCommandPalette: () => void;
  onBeforeNavigate?: () => void;
  isWorkspaceEmpty?: boolean;
  onEmptyModuleClick?: (label: string) => void;
  user?: User | null;
  isReadOnlyClient?: boolean;
  effectiveCompanyRole?: DespachoRole | 'OWNER' | null;
}

export function useBarraLateral({
  sidebarCollapsed,
  setSidebarCollapsed,
  mobileMenuOpen,
  setMobileMenuOpen,
  currentPath,
  navItems,
  onOpenCommandPalette,
  onBeforeNavigate,
  isWorkspaceEmpty = false,
  onEmptyModuleClick,
  user,
  isReadOnlyClient = false,
  effectiveCompanyRole = null
}: AppShellSidebarProps) {
  const { hasAdminAccess } = useAuth();
  const supportSession = useSupportSession();
  const mobileMenuBtnRef = useRef<HTMLButtonElement>(null);
  const drawerCloseBtnRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const activeAdminTab = useRouterState({
    select: (s) => readSearchParam(s.location.search, 'tab')
  });
  const isOwner = (hasAdminAccess || checkIsSuperAdmin(user ?? null)) && !supportSession;
  const visibleNavItems = filterNavItemsForRole(navItems, isReadOnlyClient, isOwner, effectiveCompanyRole);
  const cmdPalettePlaceholder = isOwner ? 'Ir a sección o acción…' : 'Buscar cuenta o módulo…';
  const cmdPaletteAriaLabel = isOwner
    ? 'Ir a sección o acción (Ctrl+K)'
    : 'Buscar cuenta o módulo (Ctrl+K)';
  const cmdPaletteTitle = isWorkspaceEmpty
    ? 'Da de alta tu primera empresa para usar el buscador universal'
    : cmdPaletteAriaLabel;

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => drawerCloseBtnRef.current?.focus());

    const getFocusables = () =>
      Array.from(
        drawerRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      );

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMobileMenuOpen(false);
        requestAnimationFrame(() => mobileMenuBtnRef.current?.focus());
        return;
      }
      if (e.key !== 'Tab' || !drawerRef.current) return;
      const focusables = getFocusables();
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;
      if (!drawerRef.current.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (!drawerRef.current || drawerRef.current.contains(e.target as Node)) return;
      (drawerCloseBtnRef.current ?? getFocusables()[0])?.focus();
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('focusin', handleFocusIn);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('focusin', handleFocusIn);
    };
  }, [mobileMenuOpen, setMobileMenuOpen]);

  useEffect(() => {
    if (!mobileMenuOpen || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    if (mediaQuery.matches) {
      setMobileMenuOpen(false);
      return;
    }
    const handleMediaChange = (e: MediaQueryListEvent) => { if (e.matches) setMobileMenuOpen(false); };
    mediaQuery.addEventListener('change', handleMediaChange);
    return () => mediaQuery.removeEventListener('change', handleMediaChange);
  }, [mobileMenuOpen, setMobileMenuOpen]);

  return {
    sidebarCollapsed, setSidebarCollapsed, mobileMenuOpen, setMobileMenuOpen, currentPath,
    onOpenCommandPalette, onBeforeNavigate, isWorkspaceEmpty, onEmptyModuleClick,
    isReadOnlyClient, mobileMenuBtnRef, drawerCloseBtnRef, drawerRef, activeAdminTab, isOwner,
    visibleNavItems, cmdPalettePlaceholder, cmdPaletteTitle
  };
}

export function AppShellSidebar(props: AppShellSidebarProps) {
  const estado = useBarraLateral(props);
  return <BarraLateral {...estado} />;
}
