import type React from 'react';
import { Loader2 } from 'lucide-react';
import type { ButtonVariant } from './Button';

export type IconButtonSize = 'sm' | 'md' | 'lg';
export type IconButtonSurface = 'light' | 'dark';

const SIZE_CLASSES: Record<IconButtonSize, string> = {
  sm: 'erp-touch-target min-h-[32px] min-w-[32px] w-8 h-8 rounded-lg',
  md: 'min-h-[36px] min-w-[36px] w-9 h-9 rounded-xl',
  lg: 'min-h-[44px] min-w-[44px] w-11 h-11 rounded-xl'
};

const LIGHT_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-blue-700 hover:bg-blue-800 text-white border border-transparent shadow-2xs',
  secondary: 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 shadow-2xs',
  ghost: 'bg-transparent hover:bg-slate-100 text-slate-600 hover:text-slate-900 border border-transparent',
  danger: 'bg-red-700 hover:bg-red-800 text-white border border-transparent shadow-2xs',
  'danger-outline': 'bg-white hover:bg-red-50 text-red-700 border border-red-300 shadow-2xs',
  warning: 'bg-amber-700 hover:bg-amber-800 text-white border border-transparent shadow-2xs',
  export: 'bg-emerald-700 hover:bg-emerald-800 text-white border border-transparent shadow-2xs',
  'export-outline': 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 shadow-2xs'
};

const DARK_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'dark-focus-ring bg-blue-700 hover:bg-blue-600 text-white border border-transparent shadow-2xs',
  secondary: 'dark-focus-ring bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 shadow-2xs',
  ghost: 'dark-focus-ring bg-transparent hover:bg-slate-800 text-slate-300 hover:text-white border border-transparent',
  danger: 'dark-focus-ring bg-red-700 hover:bg-red-600 text-white border border-transparent shadow-2xs',
  'danger-outline': 'dark-focus-ring bg-slate-900 hover:bg-red-950/60 text-red-300 border border-red-700/70',
  warning: 'dark-focus-ring bg-amber-800 hover:bg-amber-700 text-white border border-transparent shadow-2xs',
  export: 'dark-focus-ring bg-emerald-800 hover:bg-emerald-700 text-white border border-transparent shadow-2xs',
  'export-outline': 'dark-focus-ring bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-300 border border-emerald-700/70'
};

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  ref?: React.Ref<HTMLButtonElement>;
  ariaLabel: string;
  size?: IconButtonSize;
  variant?: ButtonVariant;
  surface?: IconButtonSurface;
  loading?: boolean;
  icon?: React.ReactNode;
}

/**
 * Botón solo-ícono accesible con `ariaLabel` obligatorio, targets táctiles WCAG y soporte para superficie clara u oscura.
 */
export function IconButton({
  ref,
  ariaLabel,
  size = 'md',
  variant = 'ghost',
  surface = 'light',
  loading = false,
  icon,
  children,
  disabled,
  type = 'button',
  className = '',
  ...rest
}: IconButtonProps) {
  const variantClass = surface === 'dark' ? DARK_VARIANTS[variant] : LIGHT_VARIANTS[variant];
  const content = loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : (icon ?? children);

  return (
    <button
      ref={ref}
      type={type}
      aria-label={ariaLabel}
      disabled={Boolean(disabled || loading)}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:active:scale-100 touch-manipulation cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0 ${SIZE_CLASSES[size]} ${variantClass} ${className}`.trim()}
      {...rest}
      title={rest.title ?? ariaLabel}
    >
      {content}
    </button>
  );
}
