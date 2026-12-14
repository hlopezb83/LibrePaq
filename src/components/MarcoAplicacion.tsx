import { AppShellSidebar } from './shell/AppShellSidebar';
import { AppShellModals } from './shell/AppShellModals';
import { WhatsAppSupportButton } from './WhatsAppSupportButton';
import { AppErrorBoundary } from './AppErrorBoundary';
import type { useNavegacion } from './AppShell';
import { EspacioDeTrabajo } from './EspacioDeTrabajo';

export function MarcoAplicacion(estado: ReturnType<typeof useNavegacion>) {
  const {
    children, companies, activeCompany, activeCompanyId, setActiveCompanyId, updatePeriod,
    companiesLoading, isReadOnlySupportMode, isReadOnlyClient, effectiveCompanyRole,
    currentPath, wizardDialogRef, switcherDialogRef, cmdDialogRef, cmdInputRef,
    shortcutsDialogRef, authDialogRef, user, toast, setLastSwitchedCompany, mobileMenuOpen,
    setMobileMenuOpen, sidebarCollapsed, setSidebarCollapsed, cmdQuery, setCmdQuery,
    globalLedgerAccountId, openLedger, closeLedger, closeAllModals, openCompanySwitcherModal,
    openNewCompanyModal, openCommandPaletteModal, isPublicPage, accounts, polizas, isOwner,
    navItems, isWorkspaceEmpty, navigateTarget
  } = estado;

  if (isPublicPage) {
    return (
      <div className="min-h-screen w-full bg-white relative">
        {children}
        <WhatsAppSupportButton variant="floating" />
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full max-w-full min-w-0 overflow-x-clip flex flex-col lg:flex-row bg-[#F3F5F8] text-slate-900">
      <a
        href="#main-content"
        className="visually-hidden focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-blue-700 focus:text-white focus:text-xs focus:font-bold focus:shadow-lg"
      >
        Saltar al contenido contable principal
      </a>

      <AppShellSidebar
        sidebarCollapsed={sidebarCollapsed} setSidebarCollapsed={setSidebarCollapsed}
        mobileMenuOpen={mobileMenuOpen} setMobileMenuOpen={setMobileMenuOpen}
        currentPath={currentPath} navItems={navItems}
        onOpenCommandPalette={openCommandPaletteModal} onBeforeNavigate={closeAllModals}
        isWorkspaceEmpty={isWorkspaceEmpty}
        onEmptyModuleClick={(label) => toast.info(`Crea tu primera empresa o abre la Empresa Ejemplo para usar "${label}".`)}
        user={user} isReadOnlyClient={isReadOnlyClient} effectiveCompanyRole={effectiveCompanyRole}
      />

      <EspacioDeTrabajo {...estado} />

      <AppErrorBoundary>
        <AppShellModals
          activeCompanyId={activeCompanyId} globalLedgerAccountId={globalLedgerAccountId}
          setGlobalLedgerAccountId={(id) => (id ? openLedger(id) : closeLedger())}
          cmdDialogRef={cmdDialogRef} cmdInputRef={cmdInputRef} cmdQuery={cmdQuery} setCmdQuery={setCmdQuery}
          navItems={navItems} accounts={accounts} companies={companies} activeCompany={activeCompany} polizas={polizas}
          navigate={navigateTarget} setActiveCompanyId={setActiveCompanyId} updatePeriod={updatePeriod}
          openCompanySwitcherModal={openCompanySwitcherModal} openNewCompanyModal={openNewCompanyModal}
          wizardDialogRef={wizardDialogRef} switcherDialogRef={switcherDialogRef}
          shortcutsDialogRef={shortcutsDialogRef} authDialogRef={authDialogRef}
          setLastSwitchedCompany={setLastSwitchedCompany} toast={toast}
          isReadOnlyClient={isReadOnlyClient || isReadOnlySupportMode} isOwner={isOwner} isWorkspaceEmpty={isWorkspaceEmpty}
          companiesLoading={companiesLoading}
          effectiveCompanyRole={effectiveCompanyRole}
        />
      </AppErrorBoundary>
    </div>
  );
}
