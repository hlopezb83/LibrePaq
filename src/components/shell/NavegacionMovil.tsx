import { Eye, Search, X } from 'lucide-react';
import { LibrePaqLogo } from '../LibrePaqLogo';
import { AppShellSidebarNavItem } from './AppShellSidebarNavItem';
import { IconButton, Kbd } from '../ui';
import type { useBarraLateral } from './AppShellSidebar';

export function NavegacionMovil(estado: ReturnType<typeof useBarraLateral>) {
  const {
    sidebarCollapsed, mobileMenuOpen, setMobileMenuOpen, currentPath, onOpenCommandPalette,
    onBeforeNavigate, isWorkspaceEmpty, onEmptyModuleClick, isReadOnlyClient,
    mobileMenuBtnRef, drawerCloseBtnRef, drawerRef, activeAdminTab, isOwner, visibleNavItems,
    cmdPalettePlaceholder, cmdPaletteTitle
  } = estado;
  return (
    <>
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
    </>
  );
}
