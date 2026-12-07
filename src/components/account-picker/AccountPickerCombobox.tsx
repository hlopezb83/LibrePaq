import React, { useState, useRef, useEffect, useMemo, useId } from 'react';
import { Search, ChevronDown } from 'lucide-react';
import { useFloating, autoUpdate, offset, flip, shift, size, FloatingPortal } from '@floating-ui/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Account, AccountWithBalance } from '../../shared/types';
import { AccountPickerDropdown } from './AccountPickerDropdown';
import { filterAccountPickerOptions } from './accountPickerSearch';
import { IconButton, Input } from '../ui';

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

function AccountPickerComboboxBase({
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

  const { refs, floatingStyles } = useFloating({
    strategy: 'fixed',
    open: effectiveOpen,
    onOpenChange: (nextOpen) => {
      if (!disabled) setIsOpen(nextOpen);
    },
    middleware: [
      offset(4),
      flip(),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ rects, availableHeight, elements }) {
          const maxW = typeof window !== 'undefined' ? Math.max(280, window.innerWidth - 32) : 360;
          Object.assign(elements.floating.style, {
            width: `${Math.min(Math.max(rects.reference.width, 320), maxW)}px`
          });
          if (listRef.current) {
            const maxListH = Math.max(120, Math.min(240, availableHeight - 48));
            listRef.current.style.maxHeight = `${maxListH}px`;
          }
        }
      })
    ],
    whileElementsMounted: autoUpdate
  });

  const rowVirtualizer = useVirtualizer({
    count: effectiveOpen ? filteredAccounts.length : 0,
    getScrollElement: () => listRef.current,
    estimateSize: () => 36,
    overscan: 6
  });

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

  useEffect(() => {
    if (!effectiveOpen || !listRef.current || filteredAccounts.length === 0) return;
    rowVirtualizer.scrollToIndex(highlightedIndex, { align: 'auto' });
  }, [highlightedIndex, effectiveOpen, filteredAccounts.length, rowVirtualizer]);

  useEffect(() => {
    if (!effectiveOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!refs.floating.current || !refs.floating.current.contains(target))
      ) {
        setIsOpen(false);
        setQuery('');
        setIsTyping(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [effectiveOpen, refs.floating]);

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

  return (
    <div
      ref={(node) => {
        containerRef.current = node;
        refs.setReference(node);
      }}
      className="relative w-full"
    >
      <Input
        id={id}
        name={id ?? 'account-picker'}
        ref={(el) => {
          inputRef.current = el;
          onInputRef?.(el);
        }}
        type="text"
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        disabled={disabled}
        aria-expanded={effectiveOpen}
        aria-controls={effectiveOpen ? listboxId : undefined}
        aria-activedescendant={
          effectiveOpen && filteredAccounts[highlightedIndex]
            ? `${listboxId}-opt-${filteredAccounts[highlightedIndex]?.id}`
            : undefined
        }
        aria-label={ariaLabel}
        aria-autocomplete="list"
        autoFocus={autoFocus}
        value={displayValue}
        title={displayValue}
        placeholder={placeholder}
        onClick={() => {
          if (disabled) return;
          if (!isOpen) {
            setIsOpen(true);
            setIsTyping(false);
          }
        }}
        onFocus={(e) => {
          if (disabled) return;
          setIsTyping(false);
          if (value) {
            const matchIdx = accounts.findIndex((a) => a.id === value);
            if (matchIdx >= 0) setHighlightedIndex(matchIdx);
          }
          const target = e.currentTarget;
          requestAnimationFrame(() => target.select());
        }}
        onChange={(e) => {
          if (disabled) return;
          setIsTyping(true);
          setQuery(e.target.value);
          if (!isOpen) setIsOpen(true);
        }}
        onKeyDown={handleKeyDown}
        leftAddon={<Search className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
        rightAddonInteractive
        rightAddon={
          <IconButton
            size="sm"
            variant="ghost"
            tabIndex={-1}
            disabled={disabled}
            ariaLabel="Abrir catálogo de cuentas (F2)"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (disabled) return;
              const next = !isOpen;
              setIsOpen(next);
              if (next) inputRef.current?.focus();
            }}
            icon={
              <ChevronDown
                className={`w-3.5 h-3.5 ${effectiveOpen ? 'rotate-180 text-blue-700' : ''}`}
                aria-hidden="true"
              />
            }
          />
        }
        className={`font-mono ${effectiveOpen ? 'border-blue-600 ring-2 ring-blue-600/20 shadow-xs' : ''}`}
      />

      {effectiveOpen && (() => {
        const portalRoot = containerRef.current?.closest('dialog') ?? undefined;
        return (
          <FloatingPortal root={portalRoot}>
            <AccountPickerDropdown
            floatingRef={refs.setFloating}
            floatingStyles={floatingStyles}
            listRef={listRef}
            listboxId={listboxId}
            query={query}
            value={value}
            highlightedIndex={highlightedIndex}
            setHighlightedIndex={setHighlightedIndex}
            filteredAccounts={filteredAccounts}
            rowVirtualizer={rowVirtualizer}
            onSelect={handleSelect}
          />
        </FloatingPortal>
        );
      })()}
    </div>
  );
}

export const AccountPickerCombobox = React.memo(AccountPickerComboboxBase);
