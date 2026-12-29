import React, { useState, useRef, useEffect, useMemo, useId } from 'react';
import type { Account, AccountWithBalance } from '../../shared/types';
import { filterAccountPickerOptions } from './accountPickerSearch';
import { useListaDeCuentas } from './useListaDeCuentas';
import { SelectorCuenta } from './SelectorCuenta';

interface AccountPickerComboboxProps {
  id?: string;
  disabled?: boolean;
  accounts: (Account | AccountWithBalance)[];
  value: string;
  onChange: (accountId: string) => void;
  onAdvance?: () => void;
  onInputRef?: (el: HTMLInputElement | null) => void;
  placeholder?: string;
  ariaLabel?: string;
  autoFocus?: boolean;
}

export const AccountPickerCombobox = React.memo(AccountPickerComboboxBase);
export const EtiquetasBancarias = React.createContext<ReadonlyMap<string, string> | undefined>(undefined);

export function useSelectorCuenta({
  id,
  disabled = false,
  accounts,
  value,
  onChange,
  onAdvance,
  onInputRef,
  placeholder = 'Buscar por código o nombre…',
  ariaLabel = 'Cuenta contable',
  autoFocus = false
}: AccountPickerComboboxProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const hasNavigatedRef = useRef(false);
  const listboxId = useId();
  const bankLabels = React.useContext(EtiquetasBancarias);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const effectiveOpen = isOpen && !disabled;

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === value),
    [accounts, value]
  );

  const filteredAccounts = useMemo(() => {
    const activeQuery = isTyping ? query : '';
    return filterAccountPickerOptions(accounts, activeQuery);
  }, [accounts, query, isTyping]);

  const {refs, floatingStyles, rowVirtualizer} = useListaDeCuentas(
    disabled, effectiveOpen, setIsOpen, listRef, filteredAccounts, highlightedIndex,
    containerRef, setQuery, setIsTyping, bankLabels
  );

  useEffect(() => {
    if (disabled && isOpen) {
      setIsOpen(false);
      setQuery('');
      setIsTyping(false);
      hasNavigatedRef.current = false;
    }
  }, [disabled, isOpen]);

  useEffect(() => {
    if (!effectiveOpen) {
      hasNavigatedRef.current = false;
    }
  }, [effectiveOpen]);

  useEffect(() => {
    if (isTyping && query.trim().length > 0) {
      setHighlightedIndex(0);
    } else if (value) {
      const matchIdx = filteredAccounts.findIndex((a) => a.id === value);
      setHighlightedIndex(matchIdx >= 0 ? matchIdx : 0);
    } else {
      setHighlightedIndex(0);
    }
  }, [query, isTyping, value, filteredAccounts]);



  const handleSelect = (account: Account | AccountWithBalance) => {
    if (disabled) return;
    hasNavigatedRef.current = false;
    onChange(account.id);
    setIsOpen(false);
    setQuery('');
    setIsTyping(false);
    if (onAdvance) onAdvance();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      hasNavigatedRef.current = true;
      if (!effectiveOpen) {
        setIsOpen(true);
      } else {
        setHighlightedIndex((prev) => (prev < filteredAccounts.length - 1 ? prev + 1 : prev));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      hasNavigatedRef.current = true;
      if (effectiveOpen) {
        setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : 0));
      }
    } else if (e.key === 'Home') {
      if (effectiveOpen && filteredAccounts.length > 0) {
        e.preventDefault();
        hasNavigatedRef.current = true;
        setHighlightedIndex(0);
      }
    } else if (e.key === 'End') {
      if (effectiveOpen && filteredAccounts.length > 0) {
        e.preventDefault();
        hasNavigatedRef.current = true;
        setHighlightedIndex(filteredAccounts.length - 1);
      }
    } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      if (effectiveOpen && filteredAccounts.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        const selected = filteredAccounts[highlightedIndex];
        if (selected) handleSelect(selected);
      } else if (!effectiveOpen) {
        e.preventDefault();
        if (!value) {
          setIsOpen(true);
          setIsTyping(false);
        } else {
          onAdvance?.();
        }
      }
    } else if (e.key === 'Tab') {
      if (
        effectiveOpen &&
        filteredAccounts.length > 0 &&
        ((isTyping && query.trim().length > 0) || hasNavigatedRef.current)
      ) {
        const selected = filteredAccounts[highlightedIndex];
        if (selected && selected.id !== value) onChange(selected.id);
      }
      hasNavigatedRef.current = false;
      setIsOpen(false);
      setQuery('');
      setIsTyping(false);
    } else if (e.key === 'Escape') {
      if (effectiveOpen) {
        e.preventDefault();
        e.stopPropagation();
        hasNavigatedRef.current = false;
        setIsOpen(false);
        setQuery('');
        setIsTyping(false);
      }
    } else if (e.key === 'F2') {
      e.preventDefault();
      setIsOpen((prev) => !prev);
      setIsTyping(false);
    }
  };

  const displayValue = isTyping
    ? query
    : selectedAccount
    ? `${selectedAccount.code} — ${selectedAccount.name}`
    : query;

  return {
    id, disabled, accounts, value, onInputRef, placeholder, ariaLabel, autoFocus,
    containerRef, inputRef, listRef, listboxId, isOpen, setIsOpen, query, setQuery,
    setIsTyping, highlightedIndex, setHighlightedIndex, effectiveOpen, filteredAccounts, refs,
    floatingStyles, rowVirtualizer, handleSelect, handleKeyDown, displayValue, bankLabels, selectedAccount
  };
}

function AccountPickerComboboxBase(props: AccountPickerComboboxProps) {
  const estado = useSelectorCuenta(props);
  return <SelectorCuenta {...estado} />;
}
