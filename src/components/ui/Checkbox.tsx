import { useId } from 'react';
import type React from 'react';

export interface CheckboxProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'checked'> {
  label: React.ReactNode;
  description?: React.ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  containerClassName?: string;
}

/**
 * Checkbox nativo accesible con `accent-blue-700`, descripción enlazada y sin anidar `<label>`.
 */
export function Checkbox({
  id,
  label,
  description,
  checked,
  onChange,
  disabled,
  containerClassName = '',
  className = '',
  ...rest
}: CheckboxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descId = `${inputId}-desc`;

  return (
    <div className={`flex items-start gap-2.5 ${containerClassName}`.trim()}>
      <input
        id={inputId}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? descId : undefined}
        onChange={(e) => onChange(e.target.checked)}
        className={`mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-blue-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${className}`.trim()}
        {...rest}
      />
      <div className="min-w-0 flex-1">
        <label
          htmlFor={inputId}
          className={`block text-xs font-semibold leading-snug ${
            disabled ? 'text-slate-600 cursor-not-allowed' : 'text-slate-800 cursor-pointer'
          }`}
        >
          {label}
        </label>
        {description && (
          <p id={descId} className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
            {description}
          </p>
        )}
      </div>
    </div>
  );
}

export interface RadioCardProps {
  id?: string;
  name: string;
  value: string;
  checked: boolean;
  onChange: (value: string) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  badge?: React.ReactNode;
  disabled?: boolean;
  className?: string;
}

/**
 * Tarjeta seleccionable con `<input type="radio">` real (`accent-blue-700`), área táctil completa y sin doble lectura en lector de pantalla.
 */
export function RadioCard({
  id,
  name,
  value,
  checked,
  onChange,
  label,
  description,
  badge,
  disabled = false,
  className = ''
}: RadioCardProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const labelId = `${inputId}-label`;
  const descId = `${inputId}-desc`;

  return (
    <div
      className={`relative flex items-start gap-3 p-3 rounded-xl border transition-colors ${
        checked
          ? 'bg-blue-50/70 border-blue-600 ring-1 ring-blue-600/30'
          : 'bg-white border-slate-300 hover:border-slate-400'
      } ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'} ${className}`.trim()}
    >
      <input
        id={inputId}
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        aria-labelledby={labelId}
        aria-describedby={description ? descId : undefined}
        onChange={() => onChange(value)}
        className="relative z-10 mt-0.5 h-4 w-4 shrink-0 accent-blue-700 cursor-pointer disabled:cursor-not-allowed"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            id={labelId}
            htmlFor={inputId}
            className={`text-xs font-bold text-slate-900 leading-snug after:absolute after:inset-0 after:content-[''] ${
              disabled ? 'cursor-not-allowed' : 'cursor-pointer'
            }`}
          >
            {label}
          </label>
          {badge && <span className="relative z-10">{badge}</span>}
        </div>
        {description && (
          <p id={descId} className="block text-[11px] text-slate-600 mt-0.5 leading-relaxed">
            {description}
          </p>
        )}
      </div>
    </div>
  );
}
