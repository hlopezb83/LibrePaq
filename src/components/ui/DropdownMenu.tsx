import { useEffect, useId, useRef } from 'react';
import type React from 'react';
import { ChevronDown } from 'lucide-react';
import { getButtonClasses, type ButtonSize, type ButtonVariant } from './Button';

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
  showCaret?: boolean;
  items: ReadonlyArray<DropdownMenuItem>;
  popoverAriaLabel?: string;
  className?: string;
  popoverClassName?: string;
}

/**
 * Menú revelador ligero sobre la Popover API nativa (`popover="auto"` + `popoverTarget`).
 * Usa CSS Anchor Positioning con fallback `getBoundingClientRect()` en `beforetoggle` para navegadores sin `position-area`.
 */
export function DropdownMenu({
  triggerLabel = 'Opciones',
  triggerAriaLabel,
  triggerIcon,
  triggerVariant = 'secondary',
  triggerSize = 'sm',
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

  useEffect(() => {
    const popoverEl = popoverRef.current;
    if (!popoverEl) return;

    const supportsAnchor =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('position-area: block-end');
    if (supportsAnchor) return;

    const handleBeforeToggle = (event: Event) => {
      const toggleEvent = event as Event & { newState?: string };
      if (toggleEvent.newState !== 'open') return;
      const triggerEl = triggerRef.current;
      if (!triggerEl) return;

      const rect = triggerEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const pad = 12;
      const estWidth = Math.max(popoverEl.offsetWidth || 176, 176);
      const estHeight = Math.max(popoverEl.offsetHeight || 160, 120);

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

    popoverEl.addEventListener('beforetoggle', handleBeforeToggle);
    return () => popoverEl.removeEventListener('beforetoggle', handleBeforeToggle);
  }, []);

  return (
    <div className={`inline-block relative ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        popoverTarget={popoverId}
        aria-label={triggerAriaLabel}
        style={{ anchorName } as React.CSSProperties}
        className={getButtonClasses(triggerVariant, triggerSize)}
      >
        {triggerIcon}
        {triggerLabel && <span>{triggerLabel}</span>}
        {showCaret && <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      </button>

      <div
        ref={popoverRef}
        id={popoverId}
        popover="auto"
        aria-label={popoverAriaLabel}
        style={{ positionAnchor: anchorName } as React.CSSProperties}
        className={`erp-dropdown-popover min-w-44 ${popoverClassName}`.trim()}
      >
        <div className="flex flex-col gap-0.5">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={item.disabled}
              onClick={() => {
                popoverRef.current?.hidePopover?.();
                item.onSelect();
              }}
              className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-semibold text-left transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                item.tone === 'danger'
                  ? 'text-red-700 hover:bg-red-50'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {item.icon && <span className="shrink-0" aria-hidden="true">{item.icon}</span>}
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
