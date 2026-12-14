import type { UseCatalogoKeyboardNavigationProps } from './useCatalogoKeyboardNavigation';

export function manejarFila(e: KeyboardEvent, focusedTreeRow: Element | null, {
  filteredAccounts, selectedAccountId, selectedIndex, collapsedCodes,
  setSelectedAccountId, setCollapsedCodes, openCreateModal, openEditModal,
  openCreateSubaccountModal, onOpenLedger, isPeriodLocked = false
}: Omit<UseCatalogoKeyboardNavigationProps, 'dialogRef' | 'ledgerAccountId'>) {
  if (e.altKey && e.key.toLowerCase() === 'n') {
    if (!isPeriodLocked) {
      e.preventDefault();
      openCreateModal();
    }
    return;
  }

  const effectiveSelectedIndex =
    selectedIndex >= 0
      ? selectedIndex
      : focusedTreeRow
      ? filteredAccounts.findIndex((a) => a.id === focusedTreeRow.id.slice('acc-row-'.length))
      : -1;

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (filteredAccounts.length === 0) return;
    if (effectiveSelectedIndex === -1) {
      const first = filteredAccounts[0];
      if (first) setSelectedAccountId(first.id);
    } else {
      const nextIndex = Math.min(filteredAccounts.length - 1, effectiveSelectedIndex + 1);
      const nextItem = filteredAccounts[nextIndex];
      if (nextItem) setSelectedAccountId(nextItem.id);
    }
    return;
  }

  if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (filteredAccounts.length === 0) return;
    if (effectiveSelectedIndex === -1) {
      const first = filteredAccounts[0];
      if (first) setSelectedAccountId(first.id);
    } else {
      const prevIndex = Math.max(0, effectiveSelectedIndex - 1);
      const prevItem = filteredAccounts[prevIndex];
      if (prevItem) setSelectedAccountId(prevItem.id);
    }
    return;
  }

  if (e.key === 'Escape') {
    if (selectedAccountId) {
      e.preventDefault();
      setSelectedAccountId(null);
    }
    return;
  }

  const focusedRowId =
    focusedTreeRow ? focusedTreeRow.id.slice('acc-row-'.length) : null;
  const currentSelected =
    effectiveSelectedIndex >= 0 && effectiveSelectedIndex < filteredAccounts.length
      ? filteredAccounts[effectiveSelectedIndex] ?? null
      : focusedRowId
      ? filteredAccounts.find((a) => a.id === focusedRowId) ?? null
      : null;

  const isCtrlD = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd';
  const isInsert = e.key === 'Insert';
  if (isCtrlD || isInsert) {
    if (!isPeriodLocked) {
      e.preventDefault();
      if (currentSelected) {
        openCreateSubaccountModal(currentSelected);
      } else if (isInsert) {
        openCreateModal();
      }
    }
    return;
  }

  if (e.key === 'F2' || e.key === 'Enter') {
    if (currentSelected && !isPeriodLocked) {
      e.preventDefault();
      openEditModal(currentSelected);
    }
    return;
  }

  if (e.key === 'Home') {
    e.preventDefault();
    if (filteredAccounts[0]) setSelectedAccountId(filteredAccounts[0].id);
    return;
  }

  if (e.key === 'End') {
    e.preventDefault();
    const last = filteredAccounts[filteredAccounts.length - 1];
    if (last) setSelectedAccountId(last.id);
    return;
  }

  if (e.key === ' ' && currentSelected && onOpenLedger) {
    e.preventDefault();
    onOpenLedger(currentSelected.id);
    return;
  }

  if (e.key === 'ArrowRight') {
    if (currentSelected && !currentSelected.isAffectable) {
      if (collapsedCodes[currentSelected.code]) {
        e.preventDefault();
        setCollapsedCodes((prev) => ({ ...prev, [currentSelected.code]: false }));
      } else {
        const nextAcc = filteredAccounts[effectiveSelectedIndex + 1];
        if (nextAcc && nextAcc.parentCode === currentSelected.code) {
          e.preventDefault();
          setSelectedAccountId(nextAcc.id);
        }
      }
    }
    return;
  }

  if (e.key === 'ArrowLeft') {
    if (currentSelected) {
      if (!currentSelected.isAffectable && !collapsedCodes[currentSelected.code]) {
        e.preventDefault();
        setCollapsedCodes((prev) => ({ ...prev, [currentSelected.code]: true }));
      } else if (currentSelected.parentCode) {
        const parentAcc = filteredAccounts.find((a) => a.code === currentSelected.parentCode);
        if (parentAcc) {
          e.preventDefault();
          setSelectedAccountId(parentAcc.id);
        }
      }
    }
    return;
  }
}
