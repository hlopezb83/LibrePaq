import { useMemo } from 'react';
import { toast as sonnerToast } from 'sonner';
import { sanitizeSentryString, sanitizeSentryUrl, sanitizeSentryValue } from '../lib/sentry-sanitizer';
import type { ToastContextType, ToastErrorOptions, ToastMethodOptions } from './ToastContext';

const lastPromotedDialogByDoc = new WeakMap<object, Element>();

function resolveToastArgs(
  messageOrOptions?: string | ToastMethodOptions,
  maybeOptions?: ToastMethodOptions
): { message: string | undefined; options: ToastMethodOptions | undefined } {
  if (typeof messageOrOptions === 'string') return { message: messageOrOptions, options: maybeOptions };
  if (typeof messageOrOptions === 'object' && messageOrOptions !== null) {
    return { message: messageOrOptions.description, options: messageOrOptions };
  }
  return { message: maybeOptions?.description, options: maybeOptions };
}

function copyErrorReport(title: string, message?: string, reportData?: unknown) {
  const payload = {
    timestamp: new Date().toISOString(),
    title: sanitizeSentryString(title),
    message: sanitizeSentryString(message || title),
    url: typeof window !== 'undefined' ? sanitizeSentryUrl(window.location.href) : '',
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    reportData: reportData !== undefined ? sanitizeSentryValue(reportData, 0) : null
  };
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(JSON.stringify(payload, null, 2))
        .then(() => {
          bringToastPortalToFront();
          sonnerToast.success('Diagnóstico copiado al portapapeles', {
            id: 'toast-copy-report-ok',
            description: 'Pégalo en WhatsApp con el equipo de soporte para revisarlo.',
            duration: 5000
          });
        })
        .catch(() => {
          bringToastPortalToFront();
          sonnerToast.error('No se pudo copiar automáticamente al portapapeles.', { id: 'toast-copy-report-err' });
        });
      return;
    }
    bringToastPortalToFront();
    sonnerToast.error('El portapapeles no está disponible en este navegador.', { id: 'toast-copy-report-err' });
  } catch {
    bringToastPortalToFront();
    sonnerToast.error('No se pudo copiar automáticamente al portapapeles.', { id: 'toast-copy-report-err' });
  }
}

function syncToastHeaderOffset(doc: Pick<Document, 'getElementById' | 'querySelector'>, el: HTMLElement) {
  if (typeof window === 'undefined' || !el.style) return;
  if (window.innerWidth < 1024) {
    el.style.removeProperty('--toast-header-offset');
    return;
  }
  const header = doc.getElementById('workspace-sticky-header');
  const bottom = header && typeof header.getBoundingClientRect === 'function' ? header.getBoundingClientRect().bottom : 0;
  const maxOffset = Math.max(68, Math.round(window.innerHeight * 0.4));
  const offset = Math.min(Math.max(68, Math.round(bottom) + 8), maxOffset);
  el.style.setProperty('--toast-header-offset', `${offset}px`);
}

export function bringToastPortalToFront(
  doc: Pick<Document, 'getElementById' | 'querySelector'> | undefined = typeof document !== 'undefined' ? document : undefined
) {
  if (!doc) return;
  const el = doc.getElementById('toast-portal-popover') as
    | (HTMLElement & { showPopover?: () => void; hidePopover?: () => void })
    | null;
  if (!el || typeof el.showPopover !== 'function') {
    lastPromotedDialogByDoc.delete(doc);
    return;
  }
  syncToastHeaderOffset(doc, el);
  try {
    const isAlreadyOpen = typeof el.matches === 'function' && el.matches(':popover-open');
    const openDialog = doc.querySelector('dialog[open]');
    if (isAlreadyOpen) {
      if (openDialog && typeof el.hidePopover === 'function') {
        if (lastPromotedDialogByDoc.get(doc) !== openDialog) {
          el.hidePopover();
          el.showPopover();
          lastPromotedDialogByDoc.set(doc, openDialog);
        }
      } else {
        lastPromotedDialogByDoc.delete(doc);
      }
      return;
    }
    el.showPopover();
    if (openDialog) lastPromotedDialogByDoc.set(doc, openDialog);
    else lastPromotedDialogByDoc.delete(doc);
  } catch {
    // Ignorar fallo de re-apertura en navegador sin soporte
  }
}

export function useNotificaciones() {
  const value = useMemo<ToastContextType>(
    () => ({
      showToast: (item) => {
        bringToastPortalToFront();
        const defaultDuration =
          item.type === 'error' || item.type === 'warning' ? 6000 : item.type === 'info' ? 4000 : 3500;
        const opts = {
          id: item.id ?? `${item.type}:${item.title}:${item.message || ''}`,
          description: item.message,
          duration: item.duration ?? defaultDuration
        };
        if (item.type === 'success') return sonnerToast.success(item.title, opts);
        if (item.type === 'error') return sonnerToast.error(item.title, opts);
        if (item.type === 'warning') return sonnerToast.warning(item.title, opts);
        return sonnerToast.info(item.title, opts);
      },
      dismissToast: (id) => sonnerToast.dismiss(id),
      success: (title, messageOrOptions, maybeOptions) => {
        bringToastPortalToFront();
        const { message, options } = resolveToastArgs(messageOrOptions, maybeOptions);
        return sonnerToast.success(title, {
          id: options?.id ?? `success:${title}:${message || ''}`,
          description: message,
          duration: options?.duration ?? 3500,
          action: options?.action
        });
      },
      error: (title, messageOrOptions, maybeOptions) => {
        bringToastPortalToFront();
        let message: string | undefined;
        let options: ToastErrorOptions | undefined;
        if (typeof messageOrOptions === 'string') {
          message = messageOrOptions;
          options = maybeOptions;
        } else if (typeof messageOrOptions === 'object' && messageOrOptions !== null) {
          options = messageOrOptions;
          message = options.description;
        }
        const shouldEnableCopy = options?.enableCopyReport ?? Boolean(options?.reportData);
        const action =
          options?.action ||
          (shouldEnableCopy
            ? { label: 'Copiar diagnóstico', onClick: () => copyErrorReport(title, message, options?.reportData) }
            : undefined);
        return sonnerToast.error(title, {
          id: options?.id ?? `error:${title}:${message || ''}`,
          description: message,
          duration: options?.duration ?? (action ? 8000 : 6000),
          action
        });
      },
      warning: (title, messageOrOptions, maybeOptions) => {
        bringToastPortalToFront();
        const { message, options } = resolveToastArgs(messageOrOptions, maybeOptions);
        return sonnerToast.warning(title, {
          id: options?.id ?? `warning:${title}:${message || ''}`,
          description: message,
          duration: options?.duration ?? 6000,
          action: options?.action
        });
      },
      info: (title, messageOrOptions, maybeOptions) => {
        bringToastPortalToFront();
        const { message, options } = resolveToastArgs(messageOrOptions, maybeOptions);
        return sonnerToast.info(title, {
          id: options?.id ?? `info:${title}:${message || ''}`,
          description: message,
          duration: options?.duration ?? 4000,
          action: options?.action
        });
      },
      promise: (promiseArg, data) => {
        bringToastPortalToFront();
        return sonnerToast.promise(promiseArg, data);
      }
    }),
    []
  );
  return value;
}
