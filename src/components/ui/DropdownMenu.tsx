import { useEffect, useId, useRef, useState } from 'react';
import type React from 'react';
import { useFloatingPopoverPosition } from '../../hooks/useFloatingPopoverPosition';
import { type ButtonSize, type ButtonSurface, type ButtonVariant } from './Button';
import { MenuDesplegable } from './MenuDesplegable';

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
 * Usa CSS Anchor Positioning con fallback compartido (`useFloatingPopoverPosition`: `getBoundingClientRect()` en `beforetoggle`
 * + re-medición en `requestAnimationFrame` + `window.addEventListener('scroll', positionPopover, true)` / `window.addEventListener('resize', positionPopover)`)
 * para navegadores sin `position-area`.
 */

export function useMenuDesplegable({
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

  const fallbackHeight = Math.min(320, Math.max(56, items.length * 36 + 12));
  useFloatingPopoverPosition({
    triggerRef,
    popoverRef,
    isOpen,
    placement: 'bottom-start',
    offset: 4,
    fallbackWidth: 200,
    fallbackHeight
  });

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

  return {
    triggerLabel, triggerAriaLabel, triggerIcon, triggerVariant, triggerSize, surface,
    disabled, showCaret, items, popoverAriaLabel, className, popoverClassName, popoverId,
    anchorName, triggerRef, popoverRef, openTriggerKeyRef, isOpen, isDark,
    handleTriggerKeyDown, handleMenuKeyDown
  };
}

export function DropdownMenu(props: DropdownMenuProps) {
  const estado = useMenuDesplegable(props);
  return <MenuDesplegable {...estado} />;
}
