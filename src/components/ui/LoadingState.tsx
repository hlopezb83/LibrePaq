import type React from 'react';
import { Loader2 } from 'lucide-react';
import { SectionCard, type SectionCardIconTone } from './SectionCard';

const ICON_TONES: Record<SectionCardIconTone, string> = {
  blue: 'bg-blue-50 text-blue-700 border-blue-200',
  amber: 'bg-amber-50 text-amber-700 border-amber-200',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  red: 'bg-red-50 text-red-700 border-red-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200'
};

export interface LoadingStateProps {
  title?: React.ReactNode;
  description?: React.ReactNode;
  iconTone?: SectionCardIconTone;
  className?: string;
  bodyClassName?: string;
  children?: React.ReactNode;
}

/**
 * Estado de carga accesible sobre `SectionCard` con región `role="status"`, `aria-live="polite"` y `aria-busy="true"`.
 */
export function LoadingState({
  title = 'Cargando información…',
  description,
  iconTone = 'blue',
  className = '',
  bodyClassName = '',
  children
}: LoadingStateProps) {
  return (
    <SectionCard as="div" className={className} bodyClassName={`py-8 sm:py-10 text-center ${bodyClassName}`.trim()}>
      <div role="status" aria-live="polite" aria-busy="true" className="flex flex-col items-center gap-3">
        <div
          className={`w-11 h-11 rounded-2xl border flex items-center justify-center ${ICON_TONES[iconTone]}`}
          aria-hidden="true"
        >
          <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-bold text-slate-900">{title}</p>
          {description && <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">{description}</p>}
        </div>
        {children}
      </div>
    </SectionCard>
  );
}
