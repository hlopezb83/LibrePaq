import { useRef } from 'react';
import type React from 'react';
import { Search, X } from 'lucide-react';
import { getControlClass, type ControlSurface } from './FormControls';
import { IconButton } from './IconButton';
import { Kbd } from './Kbd';

export interface SearchInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'size'> {
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
  clearLabel?: string;
  size?: 'md' | 'sm';
  surface?: ControlSurface;
  containerClassName?: string;
  hintKey?: string;
}

/**
 * Buscador estandarizado del ERP con landmark `<search>`, supresión del botón `×` nativo de WebKit,
 * atajo `Esc` para limpiar y botón accesorio de limpieza con `IconButton`.
 */
export function SearchInput({
  value,
  onChange,
  ariaLabel,
  clearLabel = 'Limpiar búsqueda',
  size = 'md',
  surface = 'light',
  containerClassName = '',
  hintKey,
  className = '',
  onKeyDown,
  placeholder,
  'aria-label': inputAriaLabel,
  ...rest
}: SearchInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const isSm = size === 'sm';
  const controlSize = getControlClass(size, surface);
  const hasValue = value.length > 0;
  const padLeft = isSm ? 'pl-8' : 'pl-9';
  const padRight = hasValue || hintKey ? (isSm ? 'pr-8' : 'pr-9') : isSm ? 'pr-2.5' : 'pr-3';
  const resolvedInputAriaLabel = inputAriaLabel ?? ariaLabel ?? placeholder;
  const iconTone = surface === 'dark' ? 'text-slate-400' : 'text-slate-500';

  return (
    <search aria-label={ariaLabel} className={`relative ${containerClassName}`.trim()}>
      <Search
        className={`${iconTone} pointer-events-none absolute top-1/2 -translate-y-1/2 ${
          isSm ? 'w-3.5 h-3.5 left-2.5' : 'w-4 h-4 left-3'
        }`}
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        type="search"
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        aria-label={resolvedInputAriaLabel}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && hasValue) {
            e.preventDefault();
            e.stopPropagation();
            onChange('');
          }
          onKeyDown?.(e);
        }}
        className={`${controlSize} ${padLeft} ${padRight} [&::-webkit-search-cancel-button]:appearance-none ${className}`.trim()}
        {...rest}
      />
      {!hasValue && hintKey && (
        <Kbd
          tone={surface}
          aria-hidden="true"
          className="hidden sm:inline-flex pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
        >
          {hintKey}
        </Kbd>
      )}
      {hasValue && (
        <IconButton
          size="sm"
          variant="ghost"
          surface={surface}
          ariaLabel={clearLabel}
          title={clearLabel}
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
          className={`erp-touch-target min-w-[28px]! min-h-[28px]! w-7! h-7! absolute top-1/2 -translate-y-1/2 ${
            isSm ? 'right-1' : 'right-1.5'
          }`}
          icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
        />
      )}
    </search>
  );
}
