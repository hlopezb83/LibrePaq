import { useEffect, useRef } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { ChevronRight, Eye, Menu, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { LibrePaqLogo, LibrePaqIcon } from '../LibrePaqLogo';
import type { CommandPaletteNavItem } from '../command-palette/CommandPaletteModal';
import type { User } from '@supabase/supabase-js';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';
import { useAuth, checkIsSuperAdmin } from '../../context/AuthContext';
import { useSupportSession } from '../../lib/support-impersonation';
import { AppShellSidebarNavItem } from './AppShellSidebarNavItem';
import { IconButton, Kbd } from '../ui';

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

export function AppShellSidebar({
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
  const routerSearch = useRouterState({
    select: (s) => (s.location.search as Record<string, unknown>) || {}
  });
  const activeAdminTab = typeof routerSearch.tab === 'string' ? routerSearch.tab : undefined;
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

  return (
    <aside
      aria-label="Barra lateral de módulos"
      className={`dark-surface w-full ${
        sidebarCollapsed ? 'lg:w-20' : 'lg:w-72'
      } lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto bg-[#0A1120] text-slate-100 flex flex-col border-b lg:border-b-0 lg:border-r border-[#1E293B] shrink-0 no-print`}
    >
      <div
        className={`px-3 py-2 lg:p-4 flex items-center ${
          sidebarCollapsed ? 'lg:flex-col lg:justify-center' : 'justify-between'
        } border-b border-[#1E293B] gap-2`}
      >
        {!sidebarCollapsed ? (
          <div className="flex items-center justify-between w-full min-w-0">
            <div className="lg:hidden min-w-0">
              <LibrePaqLogo variant="horizontal" size="sm" theme="dark" badge="PRO" showSubtitle={false} />
            </div>
            <div className="hidden lg:block min-w-0">
              <LibrePaqLogo variant="horizontal" size="md" theme="dark" badge="PRO" />
            </div>

            <div className="hidden lg:inline-flex shrink-0">
              <IconButton
                surface="dark"
                size="sm"
                variant="ghost"
                onClick={() => setSidebarCollapsed(true)}
                title="Colapsar menú lateral (Ctrl+B)"
                ariaLabel="Colapsar menú lateral"
                icon={<PanelLeftClose className="w-4 h-4" aria-hidden="true" />}
              />
            </div>
          </div>
        ) : (
          <>
            <div className="lg:hidden min-w-0">
              <LibrePaqLogo variant="horizontal" size="sm" theme="dark" badge="PRO" showSubtitle={false} />
            </div>
            <div className="hidden lg:flex flex-col items-center gap-1.5 w-full">
              <IconButton
                surface="dark"
                size="md"
                variant="ghost"
                onClick={() => setSidebarCollapsed(false)}
                title="Expandir menú lateral (Ctrl+B)"
                ariaLabel="Expandir menú lateral"
                className="flex-col w-auto! h-auto! gap-1 p-1.5 hover:bg-[#111C35] group"
              >
                <span className="w-9 h-9 flex items-center justify-center">
                  <LibrePaqIcon size="md" className="group-hover:hidden" />
                  <PanelLeftOpen
                    className="w-5 h-5 text-cyan-400 hidden group-hover:block"
                    aria-hidden="true"
                  />
                </span>
                <span className="text-slate-300 group-hover:text-white text-[11px] font-mono flex items-center gap-0.5">
                  <ChevronRight className="w-3 h-3" aria-hidden="true" />
                  <span aria-hidden="true">Abrir</span>
                </span>
              </IconButton>
            </div>
          </>
        )}

        <div className="flex items-center gap-1.5 lg:hidden ml-auto shrink-0">
          <IconButton
            surface="dark"
            size="md"
            variant="secondary"
            disabled={isWorkspaceEmpty}
            onClick={onOpenCommandPalette}
            ariaLabel={cmdPaletteTitle}
            title={cmdPaletteTitle}
            icon={<Search className="w-4 h-4" aria-hidden="true" />}
          />
          <IconButton
            ref={mobileMenuBtnRef}
            surface="dark"
            size="md"
            variant="secondary"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-controls="primary-sidebar-nav"
            ariaLabel={mobileMenuOpen ? 'Cerrar menú de módulos' : 'Abrir menú de módulos'}
            icon={mobileMenuOpen ? <X className="w-4 h-4" aria-hidden="true" /> : <Menu className="w-4 h-4" aria-hidden="true" />}
          />
        </div>
      </div>

      {mobileMenuOpen && (
        <div
          aria-hidden="true"
          onClick={() => { setMobileMenuOpen(false); requestAnimationFrame(() => mobileMenuBtnRef.current?.focus()); }}
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-xs lg:hidden"
        />
      )}

      <div
        ref={drawerRef}
        role={mobileMenuOpen ? 'dialog' : undefined}
        aria-modal={mobileMenuOpen ? true : undefined}
        aria-label={mobileMenuOpen ? 'Menú de módulos' : undefined}
        className={`flex-1 flex flex-col min-h-0 overflow-y-auto overscroll-contain ${
          mobileMenuOpen
            ? 'fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] max-h-[100dvh] pb-[env(safe-area-inset-bottom)] bg-[#0A1120] border-r border-[#1E293B] shadow-2xl lg:static lg:inset-auto lg:z-auto lg:w-auto lg:max-w-none lg:max-h-none lg:pb-0 lg:border-r-0 lg:shadow-none'
            : 'hidden lg:flex'
        }`}
      >
        {mobileMenuOpen && (
          <div className="flex lg:hidden items-center justify-between px-3 py-2.5 border-b border-[#1E293B] shrink-0">
            <LibrePaqLogo variant="horizontal" size="sm" theme="dark" badge="PRO" showSubtitle={false} />
            <IconButton
              ref={drawerCloseBtnRef}
              surface="dark"
              size="md"
              variant="ghost"
              onClick={() => { setMobileMenuOpen(false); requestAnimationFrame(() => mobileMenuBtnRef.current?.focus()); }}
              ariaLabel="Cerrar menú de módulos"
              icon={<X className="w-4 h-4" aria-hidden="true" />}
            />
          </div>
        )}

        <div className="hidden lg:block px-2.5 pt-2.5">
          {!sidebarCollapsed ? (
            <button
              type="button"
              disabled={isWorkspaceEmpty}
              onClick={onOpenCommandPalette}
              title={cmdPaletteTitle}
              aria-label={cmdPaletteTitle}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl bg-[#111C35] hover:bg-slate-800/90 border border-[#1E293B] text-xs text-slate-200 disabled:opacity-45 disabled:cursor-not-allowed transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:active:scale-100 touch-manipulation cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                <span>{cmdPalettePlaceholder}</span>
              </span>
              <Kbd tone="dark">Ctrl K</Kbd>
            </button>
          ) : (
            <IconButton
              surface="dark"
              size="md"
              variant="secondary"
              disabled={isWorkspaceEmpty}
              onClick={onOpenCommandPalette}
              title={cmdPaletteTitle}
              ariaLabel={cmdPaletteTitle}
              icon={<Search className="w-4 h-4" aria-hidden="true" />}
              className="w-full"
            />
          )}
        </div>

        <nav id="primary-sidebar-nav" aria-label="Menú principal" className="px-2 pt-2 pb-6 lg:p-2 flex-1 space-y-1.5 lg:space-y-1">
          {!sidebarCollapsed && (
            <div className="px-2.5 py-1 flex items-center justify-between gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              {!isOwner && isReadOnlyClient ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-900/70 text-sky-200 border border-sky-700/70 text-[11px] font-semibold normal-case tracking-normal">
                  <Eye className="w-3 h-3 shrink-0" aria-hidden="true" />
                  Portal de Cliente (Solo Lectura)
                </span>
              ) : (
                <>
                  <span>{isOwner ? 'Consola de Propietario' : 'Módulos Contables'}</span>
                  <span className="font-mono text-[11px] text-slate-300">
                    {`Alt+1..${visibleNavItems.length}`}
                  </span>
                </>
              )}
            </div>
          )}
          <ul className="grid grid-cols-1 gap-1" role="list">
            {visibleNavItems.map((item, idx) => (
              <AppShellSidebarNavItem
                key={item.to}
                item={{ ...item, shortcut: `Alt+${idx + 1}` }}
                isOwner={isOwner}
                isWorkspaceEmpty={isWorkspaceEmpty}
                currentPath={currentPath}
                activeAdminTab={activeAdminTab}
                sidebarCollapsed={sidebarCollapsed && !mobileMenuOpen}
                onNavigateItem={() => {
                  onBeforeNavigate?.();
                  setMobileMenuOpen(false);
                  requestAnimationFrame(() => {
                    const mainEl = document.getElementById('main-content');
                    if (mainEl) {
                      if (!mainEl.hasAttribute('tabindex')) mainEl.setAttribute('tabindex', '-1');
                      mainEl.focus();
                    }
                  });
                }}
                onEmptyModuleClick={onEmptyModuleClick}
              />
            ))}
          </ul>
        </nav>
      </div>
    </aside>
  );
}
