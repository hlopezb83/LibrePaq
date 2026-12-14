import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AccountWithBalance, Company, Poliza } from '../../shared/types';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';
import { useCommandPaletteItems, type FlattenedItem } from './useCommandPaletteItems';
import type { CommandPaletteNavItem } from './commandPaletteTypes';
import { BuscadorGlobal } from './BuscadorGlobal';

export type { CommandPaletteNavItem };

export interface CommandPaletteModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  inputRef: React.RefObject<HTMLInputElement | null>;
  isOpen: boolean;
  onClose: () => void;
  query: string;
  onQueryChange: (val: string) => void;
  navItems: CommandPaletteNavItem[];
  accounts: AccountWithBalance[];
  companies?: Company[];
  activeCompany?: Company | null;
  polizas?: Poliza[];
  onSelectRoute: (to: string) => void;
  onSelectAccount: (accountId: string) => void;
  onSelectCompany?: (companyId: string) => void;
  onSelectPeriod?: (year: number, period: number) => void;
  onOpenCompanySwitcher?: () => void;
  onOpenNewCompanyWizard?: () => void;
  onOpenDeliverables?: () => void;
  isReadOnlyClient?: boolean;
  isOwner?: boolean;
  isWorkspaceEmpty?: boolean;
  effectiveCompanyRole?: DespachoRole | 'OWNER' | null;
}

export function useBuscadorGlobal({
  dialogRef,
  inputRef,
  isOpen,
  onClose,
  query,
  onQueryChange,
  navItems,
  accounts,
  companies = [],
  activeCompany = null,
  polizas = [],
  onSelectRoute,
  onSelectAccount,
  onSelectCompany,
  onSelectPeriod,
  onOpenCompanySwitcher,
  onOpenNewCompanyWizard,
  onOpenDeliverables,
  isReadOnlyClient = false,
  isOwner = false,
  isWorkspaceEmpty = false,
  effectiveCompanyRole = null
}: CommandPaletteModalProps) {
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [pendingSwitchCompany, setPendingSwitchCompany] = useState<Company | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const wasPendingConfirmRef = useRef(false);

  useEffect(() => {
    if (!isOpen) setPendingSwitchCompany(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || pendingSwitchCompany) return;
    const rafId = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(rafId);
  }, [isOpen, pendingSwitchCompany, inputRef]);

  const closePalette = () => {
    setPendingSwitchCompany(null);
    onClose();
  };

  const handleRequestCompanySwitch = (companyId: string) => {
    const target = companies.find((c) => c.id === companyId);
    if (!target || target.id === activeCompany?.id) {
      closePalette();
      onSelectCompany?.(companyId);
      return;
    }
    setPendingSwitchCompany(target);
  };

  const flattenedItems = useCommandPaletteItems({
    query,
    navItems,
    accounts,
    companies,
    activeCompany,
    polizas,
    onSelectRoute,
    onSelectAccount,
    onSelectCompany: handleRequestCompanySwitch,
    onSelectPeriod,
    onOpenCompanySwitcher,
    onOpenNewCompanyWizard,
    onOpenDeliverables,
    isReadOnlyClient,
    isOwner,
    isWorkspaceEmpty,
    effectiveCompanyRole
  });

  const groupedCategories = useMemo(() => {
    const groups: Array<{ categoryTitle: string; entries: Array<{ item: FlattenedItem; globalIndex: number }> }> = [];
    flattenedItems.forEach((item, globalIndex) => {
      const last = groups[groups.length - 1];
      if (!last || last.categoryTitle !== item.categoryTitle) {
        groups.push({ categoryTitle: item.categoryTitle, entries: [{ item, globalIndex }] });
      } else {
        last.entries.push({ item, globalIndex });
      }
    });
    return groups;
  }, [flattenedItems]);

  const executeItem = (item: FlattenedItem) => {
    const isSwitchingOtherCompany =
      item.category === 'COMPANIES' && item.id !== `comp-${activeCompany?.id ?? ''}`;
    if (!isSwitchingOtherCompany) closePalette();
    item.action();
  };

  useEffect(() => { setHighlightedIndex(0); }, [query]);
  useEffect(() => {
    setHighlightedIndex((prev) => (flattenedItems.length === 0 ? 0 : Math.min(prev, flattenedItems.length - 1)));
  }, [flattenedItems.length]);

  useEffect(() => {
    if (pendingSwitchCompany) {
      wasPendingConfirmRef.current = true;
      requestAnimationFrame(() => dialogRef.current?.querySelector<HTMLInputElement>('#cmd-switch-rfc-confirm')?.focus());
    } else if (wasPendingConfirmRef.current) {
      wasPendingConfirmRef.current = false;
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [pendingSwitchCompany, dialogRef, inputRef]);

  useEffect(() => {
    itemRefs.current[highlightedIndex]?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }, [highlightedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (pendingSwitchCompany && e.key !== 'Escape') return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flattenedItems.length > 0) setHighlightedIndex((prev) => (prev + 1) % flattenedItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flattenedItems.length > 0) setHighlightedIndex((prev) => (prev - 1 + flattenedItems.length) % flattenedItems.length);
    } else if (e.key === 'Home') {
      e.preventDefault();
      if (flattenedItems.length > 0) setHighlightedIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      if (flattenedItems.length > 0) setHighlightedIndex(flattenedItems.length - 1);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      if (flattenedItems.length > 0) setHighlightedIndex((prev) => Math.min(flattenedItems.length - 1, prev + 5));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      if (flattenedItems.length > 0) setHighlightedIndex((prev) => Math.max(0, prev - 5));
    } else if (e.key === 'Enter') {
      if (pendingSwitchCompany || e.target !== inputRef.current) return;
      e.preventDefault();
      const currentItem = flattenedItems[highlightedIndex];
      if (currentItem) executeItem(currentItem);
    }
  };

  return {
    dialogRef, inputRef, isOpen, query, onQueryChange, activeCompany, onSelectCompany,
    highlightedIndex, setHighlightedIndex, pendingSwitchCompany, setPendingSwitchCompany,
    itemRefs, closePalette, flattenedItems, groupedCategories, executeItem, handleKeyDown
  };
}

export function CommandPaletteModal(props: CommandPaletteModalProps) {
  const estado = useBuscadorGlobal(props);
  return <BuscadorGlobal {...estado} />;
}
