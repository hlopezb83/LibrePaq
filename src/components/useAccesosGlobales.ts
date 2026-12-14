import { useCallback, useEffect, useRef, useState } from 'react';
import { useUIModal } from '../context/UIModalContext';

export function useAccesosGlobales(currentPath: string) {
  const wizardDialogRef = useRef<HTMLDialogElement>(null), switcherDialogRef = useRef<HTMLDialogElement>(null);
  const cmdDialogRef = useRef<HTMLDialogElement>(null), cmdInputRef = useRef<HTMLInputElement>(null);
  const shortcutsDialogRef = useRef<HTMLDialogElement>(null), authDialogRef = useRef<HTMLDialogElement>(null);
  const [cmdQuery, setCmdQuery] = useState('');
  const {
    globalLedgerAccountId,
    openLedger,
    closeLedger,
    openCompanyWizard,
    openCompanySwitcher,
    openShortcuts,
    openAuth,
    openCommandPalette,
    closeModal,
    isModalOpen,
    closeAllModals
  } = useUIModal();
  const isCommandPaletteOpen = isModalOpen('COMMAND_PALETTE');
  const openCompanySwitcherModal = useCallback(() => openCompanySwitcher(), [openCompanySwitcher]);
  const openShortcutsModal = useCallback(() => openShortcuts(), [openShortcuts]);
  const openNewCompanyModal = useCallback(() => openCompanyWizard(), [openCompanyWizard]);
  const openAuthModal = useCallback(() => openAuth(), [openAuth]);
  const openCommandPaletteModal = useCallback(() => {
    setCmdQuery('');
    openCommandPalette();
  }, [openCommandPalette]);
  const closeShortcutsModal = useCallback(() => closeModal('SHORTCUTS'), [closeModal]);
  const closeCommandPaletteModal = useCallback(() => closeModal('COMMAND_PALETTE'), [closeModal]);
  const closeCompanySwitcherModal = useCallback(() => closeModal('COMPANY_SWITCHER'), [closeModal]);
  useEffect(() => { closeAllModals(); }, [currentPath, closeAllModals]);

  return {
    wizardDialogRef, switcherDialogRef, cmdDialogRef, cmdInputRef, shortcutsDialogRef, authDialogRef,
    cmdQuery, setCmdQuery, globalLedgerAccountId, openLedger, closeLedger, isCommandPaletteOpen,
    openCompanySwitcherModal, openShortcutsModal, openNewCompanyModal, openAuthModal,
    closeAllModals, openCommandPaletteModal, closeShortcutsModal, closeCommandPaletteModal, closeCompanySwitcherModal
  };
}
