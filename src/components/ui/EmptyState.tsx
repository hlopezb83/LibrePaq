import type React from 'react';

export type EmptyStateTone = 'slate' | 'blue' | 'emerald' | 'red';
export type EmptyStateSurface = 'light' | 'dark';

const ICON_BOX_TONES: Record<EmptyStateSurface, Record<EmptyStateTone, string>> = {
  light: {
    slate: 'bg-slate-100 text-slate-600 border-slate-200',
    blue: 'bg-blue-50 text-blue-700 border-blue-200',
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    red: 'bg-red-50 text-red-700 border-red-200'
  },
  dark: {
    slate: 'bg-slate-800 text-slate-200 border-slate-700',
    blue: 'bg-blue-950/80 text-blue-200 border-blue-800',
    emerald: 'bg-emerald-950/80 text-emerald-200 border-emerald-800',
    red: 'bg-red-950/80 text-red-200 border-red-800'
  }
};

export interface EmptyStateProps {
  icon?: React.ReactNode;
  tone?: EmptyStateTone;
  surface?: EmptyStateSurface;
  variant?: 'plain' | 'card' | 'dashed';
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Estado vacío y de cero resultados unificado para tablas, módulos y paneles contables.
 */
export function EmptyState({
  icon,
  tone = 'blue',
  surface = 'light',
  variant = 'plain',
  title,
  description,
  actions,
  className = ''
}: EmptyStateProps) {
  const isDark = surface === 'dark';
  const containerVariant =
    variant === 'card'
      ? isDark
        ? 'bg-slate-900 rounded-2xl border border-slate-700 shadow-2xs p-8 sm:p-10'
        : 'bg-white rounded-2xl border border-slate-300/90 shadow-2xs p-8 sm:p-10'
      : variant === 'dashed'
        ? isDark
          ? 'bg-slate-900/60 rounded-2xl border border-dashed border-slate-700 p-6 sm:p-8'
          : 'bg-slate-50/70 rounded-2xl border border-dashed border-slate-300 p-6 sm:p-8'
        : 'py-8 sm:py-10 px-4';

  return (
    <div className={`text-center ${containerVariant} ${className}`.trim()}>
      {icon && (
        <div
          className={`w-12 h-12 rounded-2xl border flex items-center justify-center mx-auto mb-3 ${ICON_BOX_TONES[surface][tone]}`}
          aria-hidden="true"
        >
          {icon}
        </div>
      )}
      <h3 className={`text-sm font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>{title}</h3>
      {description && (
        <p className={`text-xs mt-1 max-w-md mx-auto leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{description}</p>
      )}
      {actions && (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">{actions}</div>
      )}
    </div>
  );
}
