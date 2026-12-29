import { Search, ChevronDown } from 'lucide-react';
import { FloatingPortal } from '@floating-ui/react';
import { AccountPickerDropdown } from './AccountPickerDropdown';
import { IconButton, Input } from '../ui';
import type { useSelectorCuenta } from './AccountPickerCombobox';

export function SelectorCuenta(estado: ReturnType<typeof useSelectorCuenta>) {
  const {
    id, disabled, accounts, value, onInputRef, placeholder, ariaLabel, autoFocus,
    containerRef, inputRef, listRef, listboxId, isOpen, setIsOpen, query, setQuery,
    setIsTyping, highlightedIndex, setHighlightedIndex, effectiveOpen, filteredAccounts, refs,
    floatingStyles, rowVirtualizer, handleSelect, handleKeyDown, displayValue, bankLabels, selectedAccount
  } = estado;
  const label = bankLabels?.get(value);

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
        aria-describedby={label ? listboxId + '-banco' : undefined}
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
          requestAnimationFrame(() => {
            if (target.ownerDocument.activeElement === target) target.select();
          });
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

      {label && selectedAccount && <div id={listboxId + '-banco'}
        className="mt-1 max-w-full whitespace-normal wrap-anywhere text-xs text-slate-700">
        <strong>{selectedAccount.currency} · {selectedAccount.name}</strong>
        <span className="block">{label}</span>
      </div>}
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
            bankLabels={bankLabels}
            rowVirtualizer={rowVirtualizer}
            onSelect={handleSelect}
          />
        </FloatingPortal>
        );
      })()}
    </div>
  );
}
