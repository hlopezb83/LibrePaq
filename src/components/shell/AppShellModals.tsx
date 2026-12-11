import React, { Suspense, lazy, useEffect, useState } from 'react';
import type { Company, AccountWithBalance, Poliza } from '../../shared/types';
import { useAuth } from '../../context/AuthContext';
import type { CommandPaletteNavItem } from '../command-palette/CommandPaletteModal';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';
import type { ToastContextType } from '../../context/ToastContext';
import { useUIModal, type UIModalId } from '../../context/UIModalContext';
import { MESES_SAT } from '../../shared/sat-constants';
import { parseNavTarget } from './parseNavTarget';
import { useWhatsAppOnboardingPrompt } from '../onboarding/useWhatsAppOnboardingPrompt';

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

interface AppShellModalsProps {
  activeCompanyId: string;
  globalLedgerAccountId: string | null;
  setGlobalLedgerAccountId: (id: string | null) => void;
  cmdDialogRef: React.RefObject<HTMLDialogElement | null>;
  cmdInputRef: React.RefObject<HTMLInputElement | null>;
  cmdQuery: string;
  setCmdQuery: (q: string) => void;
  navItems: CommandPaletteNavItem[];
  accounts: AccountWithBalance[];
  companies: Company[];
  activeCompany: Company | null;
  polizas: Poliza[];
  navigate: (opts: { to: string; search?: Record<string, string> }) => void;
  setActiveCompanyId: (id: string, comp?: Company) => void;
  updatePeriod: (year: number, period: number) => void;
  openCompanySwitcherModal: () => void;
  openNewCompanyModal: () => void;
  wizardDialogRef: React.RefObject<HTMLDialogElement | null>;
  switcherDialogRef: React.RefObject<HTMLDialogElement | null>;
  shortcutsDialogRef: React.RefObject<HTMLDialogElement | null>;
  authDialogRef: React.RefObject<HTMLDialogElement | null>;
  setLastSwitchedCompany: (comp: Company | null) => void;
  toast: ToastContextType;
  isReadOnlyClient?: boolean;
  isOwner?: boolean;
  isWorkspaceEmpty?: boolean;
  companiesLoading?: boolean;
  effectiveCompanyRole?: DespachoRole | 'OWNER' | null;
}

export function AppShellModals({
  activeCompanyId,
  globalLedgerAccountId,
  setGlobalLedgerAccountId,
  cmdDialogRef,
  cmdInputRef,
  cmdQuery,
  setCmdQuery,
  navItems,
  accounts,
  companies,
  activeCompany,
  polizas,
  navigate,
  setActiveCompanyId,
  updatePeriod,
  openCompanySwitcherModal,
  openNewCompanyModal,
  wizardDialogRef,
  switcherDialogRef,
  shortcutsDialogRef,
  authDialogRef,
  setLastSwitchedCompany,
  toast,
  isReadOnlyClient = false,
  isOwner = false,
  isWorkspaceEmpty = false,
  companiesLoading = false,
  effectiveCompanyRole = null
}: AppShellModalsProps) {
  const { user, isGuest, loading: authLoading } = useAuth();
  const whatsAppDialogRef = React.useRef<HTMLDialogElement>(null);
  const { isModalOpen, closeModal, deliverablesTab, openDeliverables, openWhatsAppOnboarding } = useUIModal();
  const [mountedModals, setMountedModals] = useState<Record<UIModalId, boolean>>({
    COMPANY_WIZARD: false,
    COMPANY_SWITCHER: false,
    SHORTCUTS: false,
    AUTH: false,
    DELIVERABLES: false,
    COMMAND_PALETTE: false,
    WHATSAPP_ONBOARDING: false
  });
  const isCommandPaletteOpen = isModalOpen('COMMAND_PALETTE');
  const isWizardOpen = isModalOpen('COMPANY_WIZARD');
  const isSwitcherOpen = isModalOpen('COMPANY_SWITCHER');
  const isShortcutsOpen = isModalOpen('SHORTCUTS');
  const isAuthOpen = isModalOpen('AUTH');
  const isDeliverablesOpen = isModalOpen('DELIVERABLES');
  const isWhatsAppOpen = isModalOpen('WHATSAPP_ONBOARDING');
  const { initialWhatsAppPhone, markWhatsAppPhoneSaved } = useWhatsAppOnboardingPrompt({
    userId: user?.id,
    isGuest,
    authLoading,
    companiesLoading,
    isOwner,
    isReadOnlySupportMode: isReadOnlyClient,
    isModalOpen,
    openWhatsAppOnboarding
  });

  useEffect(() => {
    setMountedModals((prev) => {
      if (
        (prev.COMMAND_PALETTE || !isCommandPaletteOpen) &&
        (prev.COMPANY_WIZARD || !isWizardOpen) &&
        (prev.COMPANY_SWITCHER || !isSwitcherOpen) &&
        (prev.SHORTCUTS || !isShortcutsOpen) &&
        (prev.AUTH || !isAuthOpen) &&
        (prev.DELIVERABLES || !isDeliverablesOpen) &&
        (prev.WHATSAPP_ONBOARDING || !isWhatsAppOpen)
      ) {
        return prev;
      }
      return {
        COMMAND_PALETTE: prev.COMMAND_PALETTE || isCommandPaletteOpen,
        COMPANY_WIZARD: prev.COMPANY_WIZARD || isWizardOpen,
        COMPANY_SWITCHER: prev.COMPANY_SWITCHER || isSwitcherOpen,
        SHORTCUTS: prev.SHORTCUTS || isShortcutsOpen,
        AUTH: prev.AUTH || isAuthOpen,
        DELIVERABLES: prev.DELIVERABLES || isDeliverablesOpen,
        WHATSAPP_ONBOARDING: prev.WHATSAPP_ONBOARDING || isWhatsAppOpen
      };
    });
  }, [isCommandPaletteOpen, isWizardOpen, isSwitcherOpen, isShortcutsOpen, isAuthOpen, isDeliverablesOpen, isWhatsAppOpen]);

  useEffect(() => {
    if (!isSwitcherOpen || !mountedModals.COMPANY_SWITCHER) return;
    const rafId = requestAnimationFrame(() =>
      switcherDialogRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
    );
    return () => cancelAnimationFrame(rafId);
  }, [isSwitcherOpen, mountedModals.COMPANY_SWITCHER, switcherDialogRef]);

  useEffect(() => {
    if (!isShortcutsOpen || !mountedModals.SHORTCUTS) return;
    const rafId = requestAnimationFrame(() =>
      shortcutsDialogRef.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
    );
    return () => cancelAnimationFrame(rafId);
  }, [isShortcutsOpen, mountedModals.SHORTCUTS, shortcutsDialogRef]);

  useEffect(() => {
    if (!isWizardOpen || !mountedModals.COMPANY_WIZARD) return;
    const rafId = requestAnimationFrame(() =>
      wizardDialogRef.current?.querySelector<HTMLInputElement>('#wizard-comp-name')?.focus()
    );
    return () => cancelAnimationFrame(rafId);
  }, [isWizardOpen, mountedModals.COMPANY_WIZARD, wizardDialogRef]);

  useEffect(() => {
    if (!isAuthOpen || !mountedModals.AUTH) return;
    const rafId = requestAnimationFrame(() =>
      authDialogRef.current?.querySelector<HTMLInputElement>('#auth-fullname, #auth-email')?.focus()
    );
    return () => cancelAnimationFrame(rafId);
  }, [isAuthOpen, mountedModals.AUTH, authDialogRef]);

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
