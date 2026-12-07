import { useEffect, useId, useRef, useState } from 'react';
import type React from 'react';
import { ChevronDown } from 'lucide-react';
import { getButtonClasses, type ButtonSize, type ButtonSurface, type ButtonVariant } from './Button';

export interface DropdownMenuItem {
  id: string;
  label: React.ReactNode;
  icon?: React.ReactNode;
  onSelect: () => void;
  tone?: 'default' | 'danger';
  disabled?: boolean;
}

export interface DropdownMenuProps {
  triggerLabel?: React.ReactNode;
  triggerAriaLabel?: string;
  triggerIcon?: React.ReactNode;
  triggerVariant?: ButtonVariant;
  triggerSize?: ButtonSize;
  surface?: ButtonSurface;
  disabled?: boolean;
  showCaret?: boolean;
  items: ReadonlyArray<DropdownMenuItem>;
  popoverAriaLabel?: string;
  className?: string;
  popoverClassName?: string;
}

/**
 * Menú revelador ligero sobre la Popover API nativa (`popover="auto"` + `popoverTarget`).
 * Usa CSS Anchor Positioning con fallback `getBoundingClientRect()` en `beforetoggle` + re-medición en `requestAnimationFrame` para navegadores sin `position-area`.
 */
export function DropdownMenu({
  triggerLabel = 'Opciones',
  triggerAriaLabel,
  triggerIcon,
  triggerVariant = 'secondary',
  triggerSize = 'sm',
  surface = 'light',
  disabled = false,
  showCaret = true,
  items,
  popoverAriaLabel,
  className = '',
  popoverClassName = ''
}: DropdownMenuProps) {
  const rawId = useId();
  const popoverId = `erp-dropdown-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const anchorName = `--anchor-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const openTriggerKeyRef = useRef<'first' | 'last' | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  const getEnabledMenuItems = (): HTMLButtonElement[] => {
    const popoverEl = popoverRef.current;
    if (!popoverEl) return [];
    return Array.from(popoverEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'));
  };

  useEffect(() => {
    const popoverEl = popoverRef.current;
    if (!popoverEl) return;

    const handleToggle = (event: Event) => {
      const toggleEvent = event as Event & { newState?: string };
      const nextOpen = toggleEvent.newState === 'open';
      setIsOpen(nextOpen);
      if (nextOpen) {
        const focusTarget = openTriggerKeyRef.current;
        openTriggerKeyRef.current = null;
        if (focusTarget) {
          requestAnimationFrame(() => {
            const enabledItems = getEnabledMenuItems();
            if (enabledItems.length === 0) return;
            const target =
              focusTarget === 'last' ? enabledItems[enabledItems.length - 1] : enabledItems[0];
            target?.focus();
          });
        }
      } else {
        openTriggerKeyRef.current = null;
      }
    };

    popoverEl.addEventListener('toggle', handleToggle);
    return () => popoverEl.removeEventListener('toggle', handleToggle);
  }, []);

  useEffect(() => {
    const popoverEl = popoverRef.current;
    if (!popoverEl) return;

    const supportsAnchor =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('position-area: block-end');
    if (supportsAnchor) return;

    const positionPopover = () => {
      const triggerEl = triggerRef.current;
      if (!triggerEl) return;

      const rect = triggerEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const pad = 12;
      const fallbackHeight = Math.min(320, Math.max(56, items.length * 36 + 12));
      const estWidth = popoverEl.offsetWidth > 0 ? popoverEl.offsetWidth : 200;
      const estHeight = popoverEl.offsetHeight > 0 ? popoverEl.offsetHeight : fallbackHeight;

      const left = Math.max(pad, Math.min(rect.left, vw - estWidth - pad));
      const fitsBelow = rect.bottom + 4 + estHeight <= vh - pad;
      const top = fitsBelow
        ? rect.bottom + 4
        : Math.max(pad, rect.top - estHeight - 4);

      popoverEl.style.position = 'fixed';
      popoverEl.style.inset = 'auto';
      popoverEl.style.margin = '0';
      popoverEl.style.left = `${Math.round(left)}px`;
      popoverEl.style.top = `${Math.round(top)}px`;
    };

    const handleBeforeToggle = (event: Event) => {
      const toggleEvent = event as Event & { newState?: string };
      if (toggleEvent.newState !== 'open') return;
      positionPopover();
      requestAnimationFrame(() => {
        if (popoverEl.matches?.(':popover-open')) {
          positionPopover();
        }
      });
    };

    popoverEl.addEventListener('beforetoggle', handleBeforeToggle);

    if (isOpen) {
      positionPopover();
      window.addEventListener('scroll', positionPopover, true);
      window.addEventListener('resize', positionPopover);
    }

    return () => {
      popoverEl.removeEventListener('beforetoggle', handleBeforeToggle);
      if (isOpen) {
        window.removeEventListener('scroll', positionPopover, true);
        window.removeEventListener('resize', positionPopover);
      }
    };
  }, [items.length, isOpen]);

  const isDark = surface === 'dark';

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'Enter' || e.key === ' ') {
      openTriggerKeyRef.current = 'first';
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const targetMode = e.key === 'ArrowUp' ? 'last' : 'first';
      openTriggerKeyRef.current = targetMode;
      const popoverEl = popoverRef.current;
      if (!popoverEl) return;
      if (popoverEl.matches?.(':popover-open')) {
        openTriggerKeyRef.current = null;
        const enabledItems = getEnabledMenuItems();
        const target = targetMode === 'last' ? enabledItems[enabledItems.length - 1] : enabledItems[0];
        target?.focus();
      } else {
        popoverEl.showPopover?.();
      }
    }
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const enabledItems = getEnabledMenuItems();
    if (enabledItems.length === 0) return;

    const currentIndex = enabledItems.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = enabledItems[(currentIndex + 1) % enabledItems.length];
      next?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = enabledItems[(currentIndex - 1 + enabledItems.length) % enabledItems.length];
      prev?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      enabledItems[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      enabledItems[enabledItems.length - 1]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      popoverRef.current?.hidePopover?.();
      triggerRef.current?.focus();
    }
  };

  return (
    <div className={`inline-block relative ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        popoverTarget={popoverId}
        onPointerDown={() => {
          openTriggerKeyRef.current = null;
        }}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={popoverId}
        aria-label={triggerAriaLabel}
        style={{ anchorName } as React.CSSProperties}
        className={getButtonClasses(triggerVariant, triggerSize, '', surface)}
      >
        {triggerIcon}
        {triggerLabel && <span>{triggerLabel}</span>}
        {showCaret && <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      </button>

      <div
        ref={popoverRef}
        id={popoverId}
        popover="auto"
        role="menu"
        aria-label={popoverAriaLabel ?? 'Opciones'}
        onKeyDown={handleMenuKeyDown}
        style={{ positionAnchor: anchorName } as React.CSSProperties}
        className={`erp-dropdown-popover min-w-44 ${isDark ? 'dark-surface bg-slate-900! border-slate-700! text-slate-100' : ''} ${popoverClassName}`.trim()}
      >
        <div className="flex flex-col gap-0.5">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              title={typeof item.label === 'string' ? item.label : undefined}
              onClick={() => {
                popoverRef.current?.hidePopover?.();
                item.onSelect();
              }}
              className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-left transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:active:scale-100 touch-manipulation cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                item.tone === 'danger'
                  ? isDark
                    ? 'text-red-300 hover:bg-red-950/60'
                    : 'text-red-700 hover:bg-red-50'
                  : isDark
                    ? 'text-slate-200 hover:bg-slate-800 hover:text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {item.icon && <span className="shrink-0" aria-hidden="true">{item.icon}</span>}
              <span className="whitespace-normal break-words leading-snug">{item.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
