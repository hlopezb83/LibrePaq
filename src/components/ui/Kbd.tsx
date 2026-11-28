import type React from 'react';

export interface KbdProps extends React.HTMLAttributes<HTMLElement> {
  tone?: 'light' | 'dark' | 'primary';
  size?: 'xs' | 'sm';
  children: React.ReactNode;
}

/**
 * Insignia tipográfica `<kbd>` uniforme con contraste WCAG AA para atajos de teclado.
 */
export function Kbd({
  tone = 'light',
  size = 'xs',
  className = '',
  children,
  ...rest
}: KbdProps) {
  const toneClass =
    tone === 'dark'
      ? 'text-slate-200 bg-slate-800 border-slate-600'
      : tone === 'primary'
        ? 'text-blue-800 bg-blue-50 border-blue-200'
        : 'text-slate-700 bg-slate-100 border-slate-300';
  const sizeClass = size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-1.5 py-0.5 text-[10px]';
  const displayClass = /\bhidden\b/.test(className) ? '' : 'inline-flex';

  return (
    <kbd
      className={`${displayClass} items-center justify-center font-mono font-bold border rounded-md leading-none ${toneClass} ${sizeClass} ${className}`.replace(/\s+/g, ' ').trim()}
      {...rest}
    >
      {children}
    </kbd>
  );
}
