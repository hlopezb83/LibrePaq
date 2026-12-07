import type React from 'react';

export interface SegmentedControlOption<T extends string> {
  id: T;
  label: React.ReactNode;
  count?: number | string;
  icon?: React.ReactNode;
  disabled?: boolean;
  title?: string;
}

export interface SegmentedControlProps<T extends string> {
  ariaLabel: string;
  options: ReadonlyArray<SegmentedControlOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  tone?: 'light' | 'dark';
  fullWidth?: boolean;
  className?: string;
}

/**
 * Selector segmentado `role="group"` accesible con `aria-pressed`, conteo tabular, modo `fullWidth` sin conflicto y soporte claro/oscuro.
 */
export function SegmentedControl<T extends string>({
  ariaLabel,
  options,
  value,
  onChange,
  size = 'sm',
  tone = 'light',
  fullWidth = false,
  className = ''
}: SegmentedControlProps<T>) {
  const isDark = tone === 'dark';
  const wrapClass = isDark
    ? 'dark-surface bg-slate-900/90 border border-slate-700'
    : 'bg-slate-100 border border-slate-200';
  const layoutClass = fullWidth
    ? 'grid grid-flow-col auto-cols-fr w-full'
    : 'inline-flex flex-wrap items-center';
  const sizeClass =
    size === 'md'
      ? 'px-3 py-1.5 text-xs sm:text-sm rounded-xl gap-2'
      : 'px-2.5 py-1 text-xs rounded-lg gap-1.5';

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`${layoutClass} gap-1 p-1 rounded-xl ${wrapClass} ${className}`.trim()}
    >
      {options.map((option) => {
        const isActive = option.id === value;
        const buttonTone = isDark
          ? isActive
            ? 'bg-blue-600 text-white shadow-2xs'
            : 'text-slate-300 hover:text-white hover:bg-slate-800'
          : isActive
            ? 'bg-blue-700 text-white shadow-2xs'
            : 'text-slate-700 hover:text-slate-900 hover:bg-white/80';

        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={isActive}
            disabled={option.disabled}
            title={option.title}
            onClick={() => onChange(option.id)}
            className={`erp-touch-target inline-flex items-center justify-center font-semibold whitespace-nowrap transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:active:scale-100 touch-manipulation cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizeClass} ${buttonTone}`.trim()}
          >
            {option.icon}
            <span>{option.label}</span>
            {option.count !== undefined && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold font-mono tabular-nums leading-none ${
                  isActive
                    ? isDark
                      ? 'bg-blue-700 text-white'
                      : 'bg-blue-800/85 text-white'
                    : isDark
                      ? 'bg-slate-800 text-slate-200 border border-slate-700'
                      : 'bg-white text-slate-700 border border-slate-200'
                }`}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
