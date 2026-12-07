import { useId } from 'react';
import type React from 'react';
import { ChevronDown, X } from 'lucide-react';

const LABEL_TEXT_CLASS = 'block text-xs font-semibold text-slate-700';
export const LABEL_CLASS = `${LABEL_TEXT_CLASS} mb-1`;

const FOCUS_CONTRACT = 'focus-visible:border-blue-600 focus-visible:ring-2 focus-visible:ring-blue-600/25';
const DARK_FOCUS_CONTRACT = 'dark-focus-ring focus-visible:border-cyan-400 focus-visible:ring-2 focus-visible:ring-cyan-400/25';

export type ControlSurface = 'light' | 'dark';

export const INPUT_BASE_CLASS = `w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 placeholder:text-slate-500 transition-colors disabled:bg-slate-100 disabled:text-slate-600 disabled:cursor-not-allowed ${FOCUS_CONTRACT}`;

export const INPUT_SM_CLASS = `w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900 placeholder:text-slate-500 transition-colors disabled:bg-slate-100 disabled:text-slate-600 disabled:cursor-not-allowed ${FOCUS_CONTRACT}`;

const INPUT_DARK_BASE_CLASS = `w-full px-3 py-2 rounded-xl border border-slate-700 bg-slate-900 text-xs text-slate-100 placeholder:text-slate-400 transition-colors disabled:bg-slate-800/70 disabled:text-slate-400 disabled:cursor-not-allowed ${DARK_FOCUS_CONTRACT}`;

const INPUT_DARK_SM_CLASS = `w-full px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-900 text-xs text-slate-100 placeholder:text-slate-400 transition-colors disabled:bg-slate-800/70 disabled:text-slate-400 disabled:cursor-not-allowed ${DARK_FOCUS_CONTRACT}`;

export function getControlClass(size: 'md' | 'sm', surface: ControlSurface): string {
  if (surface === 'dark') {
    return size === 'sm' ? INPUT_DARK_SM_CLASS : INPUT_DARK_BASE_CLASS;
  }
  return size === 'sm' ? INPUT_SM_CLASS : INPUT_BASE_CLASS;
}

export interface FormFieldProps {
  label: React.ReactNode;
  labelExtra?: React.ReactNode;
  htmlFor: string;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  hintId?: string;
  errorId?: string;
  required?: boolean;
  surface?: ControlSurface;
  className?: string;
  children: React.ReactNode;
}

/**
 * Envuelve controles de formulario con etiqueta uniforme `text-xs font-semibold`, acción auxiliar externa y ayuda/error enlazables.
 */
export function FormField({
  label,
  labelExtra,
  htmlFor,
  hint,
  error,
  hintId,
  errorId,
  required,
  surface = 'light',
  className = '',
  children
}: FormFieldProps) {
  const generatedId = useId();
  const resolvedErrorId = errorId ?? `${htmlFor || generatedId}-error`;
  const resolvedHintId = hintId ?? `${htmlFor || generatedId}-hint`;
  const isDark = surface === 'dark';
  const labelTextClass = isDark ? 'block text-xs font-semibold text-slate-200' : LABEL_TEXT_CLASS;
  const requiredTone = isDark ? 'text-red-400' : 'text-red-700';
  const errorTone = isDark ? 'text-red-400' : 'text-red-700';
  const hintTone = isDark ? 'text-slate-300' : 'text-slate-600';

  return (
    <div className={className}>
      {labelExtra ? (
        <div className="flex items-center justify-between gap-2 mb-1">
          <label htmlFor={htmlFor} className={labelTextClass}>
            {label}
            {required && (
              <span className={`${requiredTone} ml-0.5`} aria-hidden="true">
                *
              </span>
            )}
          </label>
          <div className="shrink-0">{labelExtra}</div>
        </div>
      ) : (
        <label htmlFor={htmlFor} className={`${labelTextClass} mb-1`}>
          {label}
          {required && (
            <span className={`${requiredTone} ml-0.5`} aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}
      {children}
      {error && (
        <p id={resolvedErrorId} role="alert" className={`mt-1 text-xs font-medium ${errorTone}`}>
          {error}
        </p>
      )}
      {!error && hint && (
        <p id={resolvedHintId} className={`mt-1 text-[11px] ${hintTone}`}>
          {hint}
        </p>
      )}
    </div>
  );
}

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  ref?: React.Ref<HTMLInputElement>;
  size?: 'md' | 'sm';
  surface?: ControlSurface;
  leftAddon?: React.ReactNode;
  rightAddon?: React.ReactNode;
  rightAddonInteractive?: boolean;
}

/** Input de texto/numérico estándar con soporte para prefijos/sufijos, addons interactivos, superficie y ref. */
export function Input({
  ref,
  size = 'md',
  surface = 'light',
  leftAddon,
  rightAddon,
  rightAddonInteractive = false,
  className = '',
  ...rest
}: InputProps) {
  const base = getControlClass(size, surface);
  const addonTone = surface === 'dark' ? 'text-slate-300' : 'text-slate-600';
  if (!leftAddon && !rightAddon) {
    return <input ref={ref} className={`${base} ${className}`.trim()} {...rest} />;
  }
  return (
    <div className="relative">
      {leftAddon && (
        <span className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs ${addonTone}`}>
          {leftAddon}
        </span>
      )}
      <input
        ref={ref}
        className={`${base} ${leftAddon ? 'pl-8' : ''} ${rightAddon ? (rightAddonInteractive ? 'pr-10' : 'pr-8') : ''} ${className}`.trim()}
        {...rest}
      />
      {rightAddon && (
        <span
          className={`${rightAddonInteractive ? 'right-1.5' : 'pointer-events-none right-3'} absolute top-1/2 -translate-y-1/2 text-xs ${addonTone}`.trim()}
        >
          {rightAddon}
        </span>
      )}
    </div>
  );
}

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  ref?: React.Ref<HTMLTextAreaElement>;
  size?: 'md' | 'sm';
  surface?: ControlSurface;
}

/** Área de texto multilínea estilizada con el mismo contrato de enfoque y contraste que `Input`. */
export function Textarea({ ref, size = 'md', surface = 'light', className = '', ...rest }: TextareaProps) {
  const base = getControlClass(size, surface);
  return <textarea ref={ref} className={`${base} ${className}`.trim()} {...rest} />;
}

export interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  ref?: React.Ref<HTMLSelectElement>;
  size?: 'md' | 'sm';
  surface?: ControlSurface;
  containerClassName?: string;
}

/** `<select>` estilizado de manera uniforme con flecha `ChevronDown` de Lucide y supresión de caret nativo. */
export function Select({
  ref,
  size = 'md',
  surface = 'light',
  containerClassName = '',
  className = '',
  children,
  ...rest
}: SelectProps) {
  const base = getControlClass(size, surface);
  const caretTone = surface === 'dark' ? 'text-slate-300' : 'text-slate-600';
  return (
    <div className={`relative min-w-0 max-w-full ${containerClassName}`.trim()}>
      <select ref={ref} className={`${base} erp-select-control appearance-none min-w-0 max-w-full truncate pl-2.5 pr-9! cursor-pointer ${surface === 'dark' ? '[color-scheme:dark]' : ''} ${className}`.trim()} {...rest}>
        {children}
      </select>
      <ChevronDown
        className={`w-3.5 h-3.5 ${caretTone} pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2`}
        aria-hidden="true"
      />
    </div>
  );
}

export interface ClearFiltersButtonProps {
  onClick: () => void;
  count?: number;
  label?: string;
  className?: string;
}

/** Botón uniforme para limpiar filtros activos en barras de búsqueda y tablas. */
export function ClearFiltersButton({
  onClick,
  count,
  label = 'Limpiar filtros',
  className = ''
}: ClearFiltersButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`erp-touch-target inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-semibold transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] touch-manipulation cursor-pointer whitespace-nowrap shrink-0 ${className}`.trim()}
    >
      <X className="w-3.5 h-3.5" aria-hidden="true" />
      <span>{count !== undefined && count > 0 ? `${label} (${count})` : label}</span>
    </button>
  );
}
