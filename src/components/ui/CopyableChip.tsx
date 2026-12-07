import type React from 'react';
import { Check, Copy } from 'lucide-react';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';

export interface CopyableChipProps {
  value: string;
  label?: React.ReactNode;
  copyKey?: string;
  ariaLabel?: string;
  copiedLabel?: string;
  surface?: 'light' | 'dark';
  size?: 'sm' | 'md';
  title?: string;
  className?: string;
  onCopy?: (value: string) => void;
}

/**
 * Chip interactivo para copiar RFCs, UUIDs, cuentas o folios fiscales con confirmación visual accesible.
 */
export function CopyableChip({
  value,
  label,
  copyKey,
  ariaLabel,
  copiedLabel = 'Copiado',
  surface = 'light',
  size = 'sm',
  title,
  className = '',
  onCopy
}: CopyableChipProps) {
  const { copiedKey, copy } = useCopyToClipboard<string>(1800);
  const resolvedKey = copyKey ?? value;
  const isCopied = copiedKey === resolvedKey;
  const isDark = surface === 'dark';

  const sizeClass =
    size === 'md'
      ? 'px-2.5 py-1 text-xs rounded-lg gap-1.5'
      : 'px-2 py-0.5 text-[11px] rounded-md gap-1';

  const toneClass = isCopied
    ? isDark
      ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700/80'
      : 'bg-emerald-50 text-emerald-800 border-emerald-300'
    : isDark
      ? 'dark-focus-ring bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700'
      : 'bg-slate-100 hover:bg-slate-200/80 text-slate-700 border-slate-300';

  const handleClick = async () => {
    const ok = await copy(value, resolvedKey);
    if (ok) {
      onCopy?.(value);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={ariaLabel ?? `Copiar ${value}`}
      title={title ?? (isCopied ? copiedLabel : `Copiar ${value}`)}
      className={`erp-touch-target inline-flex items-center font-mono border transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:active:scale-100 touch-manipulation cursor-pointer ${sizeClass} ${toneClass} ${className}`.trim()}
    >
      <span className="truncate">{label ?? value}</span>
      {isCopied ? (
        <>
          <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span className="font-sans font-semibold">{copiedLabel}</span>
        </>
      ) : (
        <Copy className="w-3 h-3 shrink-0 opacity-75" aria-hidden="true" />
      )}
    </button>
  );
}
