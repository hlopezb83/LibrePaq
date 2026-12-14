import React, { useEffect, useState } from 'react';
import type { Company, AccountWithBalance, Poliza } from '../../shared/types';
import { useAuth } from '../../context/AuthContext';
import type { CommandPaletteNavItem } from '../command-palette/CommandPaletteModal';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';
import type { ToastContextType } from '../../context/ToastContext';
import { useUIModal, type UIModalId } from '../../context/UIModalContext';
import { useWhatsAppOnboardingPrompt } from '../onboarding/useWhatsAppOnboardingPrompt';
import { DialogosGlobales } from './DialogosGlobales';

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

export function useDialogosGlobales({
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

  return {
    activeCompanyId, globalLedgerAccountId, setGlobalLedgerAccountId, cmdDialogRef,
    cmdInputRef, cmdQuery, setCmdQuery, navItems, accounts, companies, activeCompany, polizas,
    navigate, setActiveCompanyId, updatePeriod, openCompanySwitcherModal, openNewCompanyModal,
    wizardDialogRef, switcherDialogRef, shortcutsDialogRef, authDialogRef,
    setLastSwitchedCompany, toast, isReadOnlyClient, isOwner, isWorkspaceEmpty,
    effectiveCompanyRole, whatsAppDialogRef, closeModal, deliverablesTab, openDeliverables,
    mountedModals, isCommandPaletteOpen, isWizardOpen, isSwitcherOpen, isShortcutsOpen,
    isAuthOpen, isDeliverablesOpen, isWhatsAppOpen, initialWhatsAppPhone,
    markWhatsAppPhoneSaved
  };
}

export function AppShellModals(props: AppShellModalsProps) {
  const estado = useDialogosGlobales(props);
  return <DialogosGlobales {...estado} />;
}
