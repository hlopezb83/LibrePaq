import { Suspense, lazy } from 'react';
import { MESES_SAT } from '../../shared/sat-constants';
import { parseNavTarget } from './parseNavTarget';
import type { useDialogosGlobales } from './AppShellModals';

const WhatsAppOnboardingModal = lazy(() =>
  import('../onboarding/WhatsAppOnboardingModal').then((m) => ({
    default: m.WhatsAppOnboardingModal
  }))
);

const CommandPaletteModal = lazy(() =>
  import('../command-palette/CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal }))
);

const CompanySwitcherModal = lazy(() =>
  import('../company-switcher/CompanySwitcherModal').then((m) => ({ default: m.CompanySwitcherModal }))
);

const AuthModal = lazy(() =>
  import('../auth/AuthModal').then((m) => ({ default: m.AuthModal }))
);

const AccountLedgerModal = lazy(() =>
  import('../account-ledger/AccountLedgerModal').then((m) => ({ default: m.AccountLedgerModal }))
);

const CompanyOnboardingWizardModal = lazy(() =>
  import('../onboarding/CompanyOnboardingWizardModal').then((m) => ({
    default: m.CompanyOnboardingWizardModal
  }))
);

const KeyboardShortcutsModal = lazy(() =>
  import('../keyboard-shortcuts/KeyboardShortcutsModal').then((m) => ({
    default: m.KeyboardShortcutsModal
  }))
);

const ExecutiveDeliverablePackageModal = lazy(() =>
  import('../../views/reportes/deliverables/ExecutiveDeliverablePackageModal').then((m) => ({
    default: m.ExecutiveDeliverablePackageModal
  }))
);

export function DialogosGlobales(estado: ReturnType<typeof useDialogosGlobales>) {
  const {
    activeCompanyId, globalLedgerAccountId, setGlobalLedgerAccountId, cmdDialogRef,
    cmdInputRef, cmdQuery, setCmdQuery, navItems, accounts, companies, activeCompany, polizas,
    navigate, setActiveCompanyId, updatePeriod, openCompanySwitcherModal, openNewCompanyModal,
    wizardDialogRef, switcherDialogRef, shortcutsDialogRef, authDialogRef,
    setLastSwitchedCompany, toast, isReadOnlyClient, isOwner, isWorkspaceEmpty,
    effectiveCompanyRole, whatsAppDialogRef, closeModal, deliverablesTab, openDeliverables,
    mountedModals, isCommandPaletteOpen, isWizardOpen, isSwitcherOpen, isShortcutsOpen,
    isAuthOpen, isDeliverablesOpen, isWhatsAppOpen, initialWhatsAppPhone,
    markWhatsAppPhoneSaved
  } = estado;

  return (
    <Suspense fallback={null}>
      {/* Modal Global de Libro Mayor / Tarjeta Auxiliar */}
      {globalLedgerAccountId && (
        <AccountLedgerModal
          companyId={activeCompanyId}
          accountId={globalLedgerAccountId}
          onClose={() => setGlobalLedgerAccountId(null)}
        />
      )}

      {/* Modal Nativo <dialog> Paleta de Comandos Rápidos (Ctrl+K) */}
      {(mountedModals.COMMAND_PALETTE || isCommandPaletteOpen) && (
        <CommandPaletteModal
          dialogRef={cmdDialogRef}
          inputRef={cmdInputRef}
          isOpen={isCommandPaletteOpen}
          onClose={() => closeModal('COMMAND_PALETTE')}
          query={cmdQuery}
          onQueryChange={setCmdQuery}
          navItems={navItems}
          accounts={accounts}
          companies={companies}
          activeCompany={activeCompany}
          polizas={polizas}
          onSelectRoute={(to) => navigate(parseNavTarget(to))}
          onSelectAccount={(id) => setGlobalLedgerAccountId(id)}
          onSelectCompany={(id) => {
            const comp = companies.find((c) => c.id === id);
            if (comp && comp.id !== activeCompanyId) {
              setLastSwitchedCompany(comp);
            }
            setActiveCompanyId(id);
            if (comp) {
              toast.success(`Empresa activa: ${comp.name} (${comp.rfc})`);
            }
          }}
          onSelectPeriod={(year, period) => {
            updatePeriod(year, period);
            const mesNombre = MESES_SAT.find((m) => m.periodo === period)?.nombre || `P${period}`;
            toast.info(`Periodo contable cambiado a: ${mesNombre} ${year}`);
          }}
          onOpenCompanySwitcher={openCompanySwitcherModal}
          onOpenNewCompanyWizard={openNewCompanyModal}
          onOpenDeliverables={() => openDeliverables('DOSSIER')}
          isReadOnlyClient={isReadOnlyClient}
          isOwner={isOwner}
          isWorkspaceEmpty={isWorkspaceEmpty}
          effectiveCompanyRole={effectiveCompanyRole}
        />
      )}

      {/* Asistente Guiado de Onboarding para Nueva Empresa (Multi-paso) */}
      {(mountedModals.COMPANY_WIZARD || isWizardOpen) && (
        <CompanyOnboardingWizardModal
          dialogRef={wizardDialogRef}
          isOpen={isWizardOpen}
          onClose={() => closeModal('COMPANY_WIZARD')}
          onCompanyCreated={(newId, createdComp) => {
            setLastSwitchedCompany(createdComp || null);
            setActiveCompanyId(newId, createdComp);
            if (createdComp) {
              toast.info(`Bienvenido a ${createdComp.name} (${createdComp.rfc})`);
            }
            navigate({ to: '/' });
          }}
        />
      )}

      {/* Modal Conmutador de Empresa Activa */}
      {(mountedModals.COMPANY_SWITCHER || isSwitcherOpen) && (
        <CompanySwitcherModal
          dialogRef={switcherDialogRef}
          isOpen={isSwitcherOpen}
          onClose={() => closeModal('COMPANY_SWITCHER')}
          companies={companies}
          activeCompanyId={activeCompanyId}
          onSelectCompany={(comp) => {
            setLastSwitchedCompany(comp);
            setActiveCompanyId(comp.id);
            toast.info(`Espacio contable abierto: ${comp.name} (${comp.rfc})`);
          }}
          onOpenNewCompanyWizard={openNewCompanyModal}
          isReadOnlyClient={isReadOnlyClient}
          effectiveCompanyRole={effectiveCompanyRole}
        />
      )}

      {/* Centro Unificado de Atajos de Teclado (F1 / ?) */}
      {(mountedModals.SHORTCUTS || isShortcutsOpen) && (
        <KeyboardShortcutsModal
          dialogRef={shortcutsDialogRef}
          isOpen={isShortcutsOpen}
          onClose={() => closeModal('SHORTCUTS')}
          onNavigate={(to) => navigate(parseNavTarget(to))}
        />
      )}

      {/* Modal de Autenticación y Acceso a la Nube */}
      {(mountedModals.AUTH || isAuthOpen) && (
        <AuthModal
          dialogRef={authDialogRef}
          isOpen={isAuthOpen}
          onClose={() => closeModal('AUTH')}
        />
      )}

      {/* Modal Centralizado de Entregables Contables y Fiscales */}
      {activeCompany && (mountedModals.DELIVERABLES || isDeliverablesOpen) && (
        <ExecutiveDeliverablePackageModal
          key={activeCompany.id}
          isOpen={isDeliverablesOpen}
          onClose={() => closeModal('DELIVERABLES')}
          company={activeCompany}
          year={activeCompany.currentYear}
          period={activeCompany.currentPeriod}
          initialTab={deliverablesTab}
        />
      )}

      {/* Modal Opcional de Captura WhatsApp Post-Signup */}
      {(mountedModals.WHATSAPP_ONBOARDING || isWhatsAppOpen) && (
        <WhatsAppOnboardingModal
          dialogRef={whatsAppDialogRef}
          isOpen={isWhatsAppOpen}
          initialPhone={initialWhatsAppPhone}
          onSaved={markWhatsAppPhoneSaved}
          onClose={() => closeModal('WHATSAPP_ONBOARDING')}
        />
      )}
    </Suspense>
  );
}
