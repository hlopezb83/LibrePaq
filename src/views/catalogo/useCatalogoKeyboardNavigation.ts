import { useEffect } from 'react';
import type { AccountWithBalance } from '../../shared/types';
import { manejarFila } from './atajosFila';

export interface UseCatalogoKeyboardNavigationProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  ledgerAccountId: string | null;
  isPeriodLocked?: boolean;
  filteredAccounts: AccountWithBalance[];
  selectedAccountId: string | null;
  selectedIndex: number;
  collapsedCodes: Record<string, boolean>;
  setSelectedAccountId: (id: string | null) => void;
  setCollapsedCodes: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  openCreateModal: () => void;
  openEditModal: (acc: AccountWithBalance) => void;
  openCreateSubaccountModal: (acc: AccountWithBalance) => void;
  onOpenLedger?: (id: string) => void;
}

export function useCatalogoKeyboardNavigation({
  dialogRef,
  ledgerAccountId,
  isPeriodLocked = false,
  filteredAccounts,
  selectedAccountId,
  selectedIndex,
  collapsedCodes,
  setSelectedAccountId,
  setCollapsedCodes,
  openCreateModal,
  openEditModal,
  openCreateSubaccountModal,
  onOpenLedger
}: UseCatalogoKeyboardNavigationProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isModalOpen = Boolean(
        dialogRef.current?.open || ledgerAccountId || document.querySelector('dialog[open]')
      );
      const activeElement = document.activeElement;
      const isArrowKey =
        e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight';
      const isCtrlDKey = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd';
      const isRowShortcutKey =
        e.key === 'F2' ||
        e.key === 'Insert' ||
        e.key === 'Escape' ||
        e.key === 'Home' ||
        e.key === 'End' ||
        isCtrlDKey;
      const focusedTreeRow =
        activeElement instanceof HTMLElement ? activeElement.closest('tr[id^="acc-row-"]') : null;
      const isRowButton = activeElement instanceof HTMLButtonElement && Boolean(focusedTreeRow);
      const isInputActive =
        activeElement instanceof HTMLInputElement ||
        activeElement instanceof HTMLTextAreaElement ||
        activeElement instanceof HTMLSelectElement ||
        (activeElement instanceof HTMLButtonElement && !((isRowButton && isArrowKey) || (isRowButton && isRowShortcutKey))) ||
        activeElement instanceof HTMLAnchorElement ||
        (activeElement as HTMLElement)?.isContentEditable;

      if (activeElement?.id === 'search-accounts' && !isModalOpen) {
        if (e.key === 'ArrowDown') {
          const first = filteredAccounts[0];
          if (first) {
            e.preventDefault();
            (activeElement as HTMLElement).blur();
            setSelectedAccountId(first.id);
          }
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          (activeElement as HTMLElement).blur();
          return;
        }
      }

      // Atajo F3 o / para enfocar el buscador de cuentas contables
      if ((e.key === 'F3' || (e.key === '/' && !isInputActive)) && !isModalOpen) {
        const searchInput = document.getElementById('search-accounts') as HTMLInputElement | null;
        if (searchInput) {
          e.preventDefault();
          searchInput.focus();
          searchInput.select();
          return;
        }
      }

      if (isModalOpen || isInputActive) return;

      manejarFila(e, focusedTreeRow, {
        filteredAccounts, selectedAccountId, selectedIndex, collapsedCodes,
        setSelectedAccountId, setCollapsedCodes, openCreateModal, openEditModal,
        openCreateSubaccountModal, onOpenLedger, isPeriodLocked
      });
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    filteredAccounts,
    selectedAccountId,
    selectedIndex,
    collapsedCodes,
    ledgerAccountId,
    isPeriodLocked,
    dialogRef,
    setSelectedAccountId,
    setCollapsedCodes,
    openCreateModal,
    openEditModal,
    openCreateSubaccountModal,
    onOpenLedger
  ]);
}
