import { useEffect, useId, useRef } from 'react';
import type React from 'react';
import { useDialogLightDismiss } from '../../hooks/useDialogLightDismiss';
import { DialogoBase } from './DialogoBase';

export type ModalMaxWidth = 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl' | '5xl' | '6xl';
export type ModalIconTone = 'blue' | 'amber' | 'red' | 'emerald' | 'slate';
export type ModalSurface = 'light' | 'dark';


export interface ModalShellProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  iconTone?: ModalIconTone;
  surface?: ModalSurface;
  titleId: string;
  descriptionId?: string;
  maxWidth?: ModalMaxWidth;
  busy?: boolean;
  deferClose?: boolean;
  closeLabel?: string;
  headerExtra?: React.ReactNode;
  headerTabs?: React.ReactNode;
  footer?: React.ReactNode;
  footerJustify?: 'end' | 'between';
  footerClassName?: string;
  bodyClassName?: string;
  usePortal?: boolean;
  noPrint?: boolean;
  role?: 'dialog' | 'alertdialog';
  dialogClassName?: string;
  children: React.ReactNode;
}

/**
 * Contenedor `<dialog>` canónico para todos los modales internos del ERP.
 * Sincroniza `showModal()`/`close()`, auto-enlaza `descriptionId`, evita doble `onClose` en `Escape` y soporta superficie clara u oscura.
 */

export function useEstadoDialogo({
  dialogRef,
  isOpen,
  onClose,
  title,
  subtitle,
  icon,
  iconTone = 'blue',
  surface = 'light',
  titleId,
  descriptionId,
  maxWidth = '2xl',
  busy = false,
  deferClose = false,
  closeLabel = 'Cerrar ventana',
  headerExtra,
  headerTabs,
  footer,
  footerJustify = 'end',
  footerClassName = '',
  bodyClassName = '',
  usePortal = false,
  noPrint = false,
  role = 'dialog',
  dialogClassName = '',
  children
}: ModalShellProps) {
  const handledByCancelRef = useRef(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const generatedDescriptionId = useId();
  const resolvedDescriptionId = descriptionId ?? (subtitle ? generatedDescriptionId : undefined);

  useEffect(() => {
    handledByCancelRef.current = false;
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!wasOpenRef.current && typeof document !== 'undefined') {
        previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      wasOpenRef.current = true;
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
    } else {
      if (dialog.open) {
        if (typeof dialog.close === 'function') {
          dialog.close();
        } else {
          dialog.removeAttribute('open');
        }
      }
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const prev = previousFocusRef.current;
        previousFocusRef.current = null;
        if (prev && prev.isConnected) {
          prev.focus();
        }
      }
    }
  }, [dialogRef, isOpen]);

  useEffect(() => {
    return () => {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const prev = previousFocusRef.current;
        previousFocusRef.current = null;
        if (prev && prev.isConnected) {
          prev.focus();
        }
      }
    };
  }, []);

  const allowLightDismiss = !busy && role !== 'alertdialog';

  useDialogLightDismiss(dialogRef, allowLightDismiss ? onClose : undefined, {
    isOpen,
    deferClose,
    enabled: allowLightDismiss && !deferClose
  });

  const markHandledByCancel = () => {
    handledByCancelRef.current = true;
    if (deferClose) {
      queueMicrotask(() => {
        if (dialogRef.current?.open) {
          handledByCancelRef.current = false;
        }
      });
    }
  };

  const isDark = surface === 'dark';
  const dialogSurfaceClass = isDark
    ? 'dark-surface bg-[#0a1120] text-slate-100 border-slate-700/90 backdrop:bg-slate-950/75 backdrop:backdrop-blur-sm'
    : 'bg-white text-slate-900 border-slate-300 backdrop:bg-slate-950/60 backdrop:backdrop-blur-xs';

  return {
    dialogRef, onClose, title, subtitle, icon, iconTone, surface, titleId, maxWidth, busy,
    deferClose, closeLabel, headerExtra, headerTabs, footer, footerJustify, footerClassName,
    bodyClassName, usePortal, noPrint, role, dialogClassName, children, handledByCancelRef,
    resolvedDescriptionId, markHandledByCancel, isDark, dialogSurfaceClass
  };
}

export function ModalShell(props: ModalShellProps) {
  const estado = useEstadoDialogo(props);
  return <DialogoBase {...estado} />;
}
