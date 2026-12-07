import type React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'ghost'
  | 'danger'
  | 'danger-outline'
  | 'warning'
  | 'export'
  | 'export-outline';

export type ButtonSize = 'sm' | 'md' | 'lg';
export type ButtonSurface = 'light' | 'dark';

const LIGHT_VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-blue-700 hover:bg-blue-800 text-white border border-transparent shadow-2xs',
  secondary: 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 shadow-2xs',
  ghost: 'bg-transparent hover:bg-slate-100 text-slate-600 hover:text-slate-900 border border-transparent',
  danger: 'bg-red-700 hover:bg-red-800 text-white border border-transparent shadow-2xs',
  'danger-outline': 'bg-white hover:bg-red-50 text-red-700 border border-red-300 shadow-2xs',
  warning: 'bg-amber-700 hover:bg-amber-800 text-white border border-transparent shadow-2xs',
  export: 'bg-emerald-700 hover:bg-emerald-800 text-white border border-transparent shadow-2xs',
  'export-outline': 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-2xs'
};

const DARK_VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'dark-focus-ring bg-blue-700 hover:bg-blue-600 text-white border border-transparent shadow-2xs',
  secondary: 'dark-focus-ring bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 shadow-2xs',
  ghost: 'dark-focus-ring bg-transparent hover:bg-slate-800 text-slate-300 hover:text-white border border-transparent',
  danger: 'dark-focus-ring bg-red-700 hover:bg-red-600 text-white border border-transparent shadow-2xs',
  'danger-outline': 'dark-focus-ring bg-slate-900 hover:bg-red-950/60 text-red-300 border border-red-700/70',
  warning: 'dark-focus-ring bg-amber-800 hover:bg-amber-700 text-white border border-transparent shadow-2xs',
  export: 'dark-focus-ring bg-emerald-800 hover:bg-emerald-700 text-white border border-transparent shadow-2xs',
  'export-outline': 'dark-focus-ring bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-300 border border-emerald-700/70'
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'erp-touch-target px-2.5 py-1.5 text-xs rounded-lg gap-1.5',
  md: 'px-3.5 py-2 text-xs rounded-xl gap-1.5',
  lg: 'px-4 py-2.5 text-xs sm:text-sm rounded-xl gap-2'
};

export function getButtonClasses(
  variant: ButtonVariant = 'secondary',
  size: ButtonSize = 'md',
  extraClassName = '',
  surface: ButtonSurface = 'light'
): string {
  const variantClasses = surface === 'dark' ? DARK_VARIANT_CLASSES[variant] : LIGHT_VARIANT_CLASSES[variant];
  return [
    'inline-flex items-center justify-center font-semibold transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:active:scale-100 touch-manipulation cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0',
    variantClasses,
    SIZE_CLASSES[size],
    extraClassName
  ]
    .filter(Boolean)
    .join(' ');
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: React.Ref<HTMLButtonElement>;
  variant?: ButtonVariant;
  size?: ButtonSize;
  surface?: ButtonSurface;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

/**
 * Botón institucional unificado del ERP LibrePaq Pro.
 * Estandariza radio, pesos tipográficos, contraste WCAG AA, superficie clara/oscura y spinner automático.
 */
export function Button({
  ref,
  variant = 'secondary',
  size = 'md',
  surface = 'light',
  loading = false,
  leftIcon,
  rightIcon,
  disabled,
  type = 'button',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={Boolean(disabled || loading)}
      aria-busy={loading || undefined}
      className={getButtonClasses(variant, size, className, surface)}
      {...rest}
    >
      {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" /> : leftIcon}
      {children}
      {rightIcon}
    </button>
  );
}
