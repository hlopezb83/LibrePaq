import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { IconButton } from './IconButton';
import type { ModalMaxWidth, ModalSurface, ModalIconTone, useEstadoDialogo } from './ModalShell';

const MAX_W_CLASSES: Record<ModalMaxWidth, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl',
  '4xl': 'max-w-4xl',
  '5xl': 'max-w-5xl',
  '6xl': 'max-w-6xl'
};

const ICON_TONE_CLASSES: Record<ModalSurface, Record<ModalIconTone, string>> = {
  light: {
    blue: 'bg-blue-50 text-blue-700 border-blue-200',
    amber: 'bg-amber-50 text-amber-700 border-amber-200',
    red: 'bg-red-50 text-red-700 border-red-200',
    emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    slate: 'bg-slate-100 text-slate-700 border-slate-200'
  },
  dark: {
    blue: 'bg-blue-950/70 text-blue-300 border-blue-800/80',
    amber: 'bg-amber-950/70 text-amber-300 border-amber-800/80',
    red: 'bg-red-950/70 text-red-300 border-red-800/80',
    emerald: 'bg-emerald-950/70 text-emerald-300 border-emerald-800/80',
    slate: 'bg-slate-800 text-slate-200 border-slate-700'
  }
};

export function DialogoBase(estado: ReturnType<typeof useEstadoDialogo>) {
  const {
    dialogRef, onClose, title, subtitle, icon, iconTone, surface, titleId, maxWidth, busy,
    deferClose, closeLabel, headerExtra, headerTabs, footer, footerJustify, footerClassName,
    bodyClassName, usePortal, noPrint, role, dialogClassName, children, handledByCancelRef,
    resolvedDescriptionId, markHandledByCancel, isDark, dialogSurfaceClass
  } = estado;

  const dialogNode = (
    <dialog
      ref={dialogRef}
      role={role === 'alertdialog' ? 'alertdialog' : undefined}
      aria-labelledby={titleId}
      aria-describedby={resolvedDescriptionId}
      closedby={busy ? 'none' : role === 'alertdialog' || deferClose ? 'closerequest' : 'any'}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || busy) return;
        if (e.currentTarget.querySelector('[popover]:popover-open')) return;
        e.preventDefault();
        markHandledByCancel();
        onClose();
      }}
      onCancel={(e) => {
        if (busy) {
          e.preventDefault();
          return;
        }
        markHandledByCancel();
        if (deferClose) e.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (handledByCancelRef.current) {
          handledByCancelRef.current = false;
          return;
        }
        if (!busy && !deferClose) onClose();
      }}
      className={`${dialogSurfaceClass} rounded-2xl shadow-2xl border w-[calc(100vw-1rem)] sm:w-full ${MAX_W_CLASSES[maxWidth]} max-h-[92dvh] open:flex open:flex-col overflow-hidden p-0 m-auto ${noPrint ? 'no-print' : ''} ${dialogClassName}`.trim()}
    >
      <header
        className={`px-4 sm:px-5 py-3.5 sm:py-4 border-b shrink-0 ${
          isDark ? 'border-slate-800 bg-[#0a1120]' : 'border-slate-200 bg-white'
        }`}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex flex-wrap items-start justify-between gap-2.5 min-w-0 flex-1">
            <div className="flex items-start sm:items-center gap-3 min-w-[min(100%,13rem)] flex-1">
              {icon && (
                <div
                  className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${ICON_TONE_CLASSES[surface][iconTone]}`}
                  aria-hidden="true"
                >
                  {icon}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <h2
                  id={titleId}
                  className={`text-sm sm:text-base font-bold leading-tight ${isDark ? 'text-white' : 'text-slate-900'}`}
                >
                  {title}
                </h2>
                {subtitle && (
                  <p
                    id={resolvedDescriptionId}
                    className={`text-xs mt-0.5 leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}
                  >
                    {subtitle}
                  </p>
                )}
              </div>
            </div>
            {headerExtra && (
              <div className="flex flex-wrap items-center justify-end gap-2 max-w-full">
                {headerExtra}
              </div>
            )}
          </div>
          <IconButton
            ariaLabel={closeLabel}
            size="lg"
            variant="ghost"
            surface={surface}
            disabled={busy}
            onClick={onClose}
            className="shrink-0"
            icon={<X className="w-5 h-5" aria-hidden="true" />}
          />
        </div>
        {headerTabs && (
          <div className={`mt-3 pt-2.5 border-t ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>{headerTabs}</div>
        )}
      </header>

      <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 ${bodyClassName}`.trim()}>
        {children}
      </div>

      {footer && (
        <footer
          className={`px-4 sm:px-5 py-3.5 border-t flex flex-wrap items-center ${footerJustify === 'between' ? 'justify-between' : 'justify-end'} gap-2.5 shrink-0 ${
            isDark ? 'border-slate-800 bg-[#111c35]' : 'border-slate-200 bg-slate-50'
          } ${footerClassName}`.trim()}
        >
          {footer}
        </footer>
      )}
    </dialog>
  );

  if (usePortal && typeof document !== 'undefined') {
    return createPortal(dialogNode, document.body);
  }
  return dialogNode;
}
