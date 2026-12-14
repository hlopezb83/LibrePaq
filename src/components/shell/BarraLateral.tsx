import { ChevronRight, Menu, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { LibrePaqLogo, LibrePaqIcon } from '../LibrePaqLogo';
import { IconButton } from '../ui';
import type { useBarraLateral } from './AppShellSidebar';
import { NavegacionMovil } from './NavegacionMovil';

export function BarraLateral(estado: ReturnType<typeof useBarraLateral>) {
  const {
    sidebarCollapsed, setSidebarCollapsed, mobileMenuOpen, setMobileMenuOpen,
    onOpenCommandPalette, isWorkspaceEmpty, mobileMenuBtnRef, cmdPaletteTitle
  } = estado;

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

      <NavegacionMovil {...estado} />
    </aside>
  );
}
