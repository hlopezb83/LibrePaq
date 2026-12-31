import { useEffect } from 'react';
import type { Company } from '../../shared/types';
import type { CommandPaletteNavItem } from '../command-palette/CommandPaletteModal';
import { parseNavTarget } from './parseNavTarget';
import { isEditingText } from '../../hooks/useSearchShortcut';

interface UseAppShellKeyboardProps {
  shortcutsDialogRef: React.RefObject<HTMLDialogElement | null>;
  cmdDialogRef: React.RefObject<HTMLDialogElement | null>;
  switcherDialogRef: React.RefObject<HTMLDialogElement | null>;
  openShortcutsModal: () => void;
  openCommandPaletteModal: () => void;
  openCompanySwitcherModal: () => void;
  closeShortcutsModal?: () => void;
  closeCommandPaletteModal?: () => void;
  closeCompanySwitcherModal?: () => void;
  closeAllModals?: () => void;
  setSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  navItems: CommandPaletteNavItem[];
  navigate: (opts: { to: string; search?: Record<string, string> }) => void;
  stepPeriod: (delta: number) => void;
  activeCompany: Company | null;
  isOwner?: boolean;
  isPublicPage?: boolean;
  disableCommandPalette?: boolean;
  onEmptyModuleShortcut?: (label: string) => void;
}

export function useAppShellKeyboard({
  shortcutsDialogRef,
  cmdDialogRef,
  switcherDialogRef,
  openShortcutsModal,
  openCommandPaletteModal,
  openCompanySwitcherModal,
  closeShortcutsModal,
  closeCommandPaletteModal,
  closeCompanySwitcherModal,
  closeAllModals,
  setSidebarCollapsed,
  navItems,
  navigate,
  stepPeriod,
  activeCompany,
  isOwner = false,
  isPublicPage = false,
  disableCommandPalette = false,
  onEmptyModuleShortcut
}: UseAppShellKeyboardProps) {
  useEffect(() => {
    if (isPublicPage) return;

    const onKeyDown = (e: KeyboardEvent) => {
      function toggleDialog(ref: React.RefObject<HTMLDialogElement | null>, open: () => void, close?: () => void) {
        e.preventDefault();
        if (Array.from(document.querySelectorAll('dialog[open]')).some(d => d !== ref.current)) return;
        if (ref.current?.open) close?.();
        else open();
      }

      if (e.key === 'F1' || (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditingText())) {
        return toggleDialog(shortcutsDialogRef, openShortcutsModal, closeShortcutsModal);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (disableCommandPalette) return;
        return toggleDialog(cmdDialogRef, openCommandPaletteModal, closeCommandPaletteModal);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e') {
        if (isOwner) return;
        if (!isEditingText()) return toggleDialog(switcherDialogRef, openCompanySwitcherModal, closeCompanySwitcherModal);
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        if (!isEditingText()) {
          if (document.querySelector('dialog[open]')) return;
          e.preventDefault();
          setSidebarCollapsed((prev) => !prev);
          return;
        }
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey && !isEditingText()) {
        if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) {
          return;
        }

        const idx = Number(e.key) - 1;
        const targetItem = Number.isInteger(idx) && idx >= 0 ? navItems[idx] : undefined;
        if (targetItem) {
          e.preventDefault();
          closeAllModals?.();
          const parsed = parseNavTarget(targetItem.to);
          if (!activeCompany && !isOwner && idx > 0 && !parsed.to.startsWith('/admin')) {
            onEmptyModuleShortcut?.(targetItem.label);
            navigate({ to: '/' });
            return;
          }
          navigate(parsed);
          return;
        }

        const previous = e.key === '[' || e.key === 'PageUp';
        if (!isOwner && (previous || e.key === ']' || e.key === 'PageDown')) {
          e.preventDefault();
          stepPeriod(previous ? -1 : 1);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    navItems,
    navigate,
    activeCompany,
    isOwner,
    isPublicPage,
    disableCommandPalette,
    shortcutsDialogRef,
    cmdDialogRef,
    switcherDialogRef,
    openShortcutsModal,
    openCommandPaletteModal,
    openCompanySwitcherModal,
    closeShortcutsModal,
    closeCommandPaletteModal,
    closeCompanySwitcherModal,
    closeAllModals,
    setSidebarCollapsed,
    stepPeriod,
    onEmptyModuleShortcut
  ]);
}
