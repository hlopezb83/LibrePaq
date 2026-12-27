import { useId } from 'react';
import type React from 'react';

export type SectionCardIconTone = 'blue' | 'amber' | 'emerald' | 'red' | 'slate';

const ICON_TONE_CLASSES: Record<SectionCardIconTone, string> = {
  blue: 'bg-blue-50 text-blue-700 border-blue-200',
  amber: 'bg-amber-50 text-amber-700 border-amber-200',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  red: 'bg-red-50 text-red-700 border-red-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200'
};

export interface SectionCardProps {
  id?: string;
  as?: 'section' | 'div';
  headingLevel?: 'h2' | 'h3';
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  iconTone?: SectionCardIconTone;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  flush?: boolean;
  headerClassName?: string;
  bodyClassName?: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Tarjeta de sección canónica del ERP con superficie blanca, borde sutil y cabecera opcional estandarizada.
 */
export function SectionCard({
  id,
  as = 'section',
  headingLevel = 'h2',
  title,
  subtitle,
  icon,
  iconTone = 'blue',
  badge,
  actions,
  flush = false,
  headerClassName = '',
  bodyClassName = '',
  className = '',
  children
}: SectionCardProps) {
  const titleId = useId();
  const hasHeader = Boolean(title || subtitle || icon || badge || actions);
  const HeadingTag = headingLevel;
  const Wrapper = as;

  return (
    <Wrapper
      id={id}
      aria-labelledby={as === 'section' && title ? titleId : undefined}
      className={`min-w-0 max-w-full bg-white rounded-2xl border border-slate-300/90 shadow-2xs ${flush ? 'overflow-hidden' : 'p-4 sm:p-5'} ${className}`.trim()}
    >
      {hasHeader && (
        <div className={`flex flex-wrap items-start sm:items-center justify-between gap-3 ${flush ? 'px-4 sm:px-5 py-3.5 border-b border-slate-200' : ''} ${headerClassName}`.trim()}>
          <div className="flex items-start sm:items-center gap-3 min-w-[min(240px,100%)] flex-1">
            {icon && (
              <div
                className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${ICON_TONE_CLASSES[iconTone]}`}
                aria-hidden="true"
              >
                {icon}
              </div>
            )}
            <div className="min-w-0 flex-1">
              {(title || badge) && (
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  {title && (
                    <HeadingTag id={titleId} className="text-sm sm:text-base font-bold text-slate-900 leading-tight">
                      {title}
                    </HeadingTag>
                  )}
                  {badge}
                </div>
              )}
              {subtitle && <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full min-w-0">{actions}</div>}
        </div>
      )}
      <div className={`min-w-0 ${hasHeader && !flush ? 'mt-4' : ''} ${bodyClassName}`.trim()}>{children}</div>
    </Wrapper>
  );
}
