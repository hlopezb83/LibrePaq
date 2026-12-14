import type React from 'react';
import { ChevronDown } from 'lucide-react';
import { getButtonClasses } from './Button';
import type { useMenuDesplegable } from './DropdownMenu';

export function MenuDesplegable(estado: ReturnType<typeof useMenuDesplegable>) {
  const {
    triggerLabel, triggerAriaLabel, triggerIcon, triggerVariant, triggerSize, surface,
    disabled, showCaret, items, popoverAriaLabel, className, popoverClassName, popoverId,
    anchorName, triggerRef, popoverRef, openTriggerKeyRef, isOpen, isDark,
    handleTriggerKeyDown, handleMenuKeyDown
  } = estado;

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
