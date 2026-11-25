import type React from 'react';
import { Search, X } from 'lucide-react';
import { INPUT_BASE_CLASS, INPUT_SM_CLASS } from './FormControls';

export interface SearchInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'size'> {
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
  clearLabel?: string;
  size?: 'md' | 'sm';
  containerClassName?: string;
  hintKey?: string;
}

/**
 * Buscador estandarizado del ERP con landmark `<search>`, supresión del botón `×` nativo de WebKit,
 * atajo `Esc` para limpiar y botón accesorio de limpieza `28x28px`.
 */
export function SearchInput({
  value,
  onChange,
  ariaLabel,
  clearLabel = 'Limpiar búsqueda',
  size = 'md',
  containerClassName = '',
  hintKey,
  className = '',
  onKeyDown,
  ...rest
}: SearchInputProps) {
  const isSm = size === 'sm';
  const controlSize = isSm ? INPUT_SM_CLASS : INPUT_BASE_CLASS;
  const hasValue = value.length > 0;
  const padLeft = isSm ? 'pl-8' : 'pl-9';
  const padRight = hasValue || hintKey ? (isSm ? 'pr-8' : 'pr-9') : isSm ? 'pr-2.5' : 'pr-3';

  return (
    <search aria-label={ariaLabel} className={`relative ${containerClassName}`.trim()}>
      <Search
        className={`text-slate-500 pointer-events-none absolute top-1/2 -translate-y-1/2 ${
          isSm ? 'w-3.5 h-3.5 left-2.5' : 'w-4 h-4 left-3'
        }`}
        aria-hidden="true"
      />
      <input
        type="search"
        value={value}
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
        <kbd
          aria-hidden="true"
          className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono font-bold text-slate-700 bg-slate-100 border border-slate-300 rounded-md pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
        >
          {hintKey}
        </kbd>
      )}
      {hasValue && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={clearLabel}
          title={clearLabel}
          className={`min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer absolute top-1/2 -translate-y-1/2 ${
            isSm ? 'right-1' : 'right-1.5'
          }`}
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </search>
  );
}
