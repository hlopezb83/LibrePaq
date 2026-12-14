import { useMemo } from 'react';
import { toast as sonnerToast } from 'sonner';
import type { ToastContextType, ToastErrorOptions } from './ToastContext';

function copyErrorReport(title: string, message?: string, reportData?: unknown) {
  const payload = {
    timestamp: new Date().toISOString(),
    title,
    message: message || title,
    url: typeof window !== 'undefined' ? window.location.href : '',
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    reportData: reportData ?? null
  };

  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(JSON.stringify(payload, null, 2))
        .then(() => {
          sonnerToast.success('¡Diagnóstico copiado al portapapeles!', {
            description: 'Pégalo en WhatsApp con el equipo de soporte para resolverlo de inmediato.',
            duration: 5000
          });
        })
        .catch(() => {
          sonnerToast.error('No se pudo copiar automáticamente al portapapeles.');
        });
      return;
    }
    sonnerToast.error('El portapapeles no está disponible en este navegador.');
  } catch {
    sonnerToast.error('No se pudo copiar automáticamente al portapapeles.');
  }
}

export function bringToastPortalToFront(
  doc: Pick<Document, 'getElementById' | 'querySelector'> | undefined = typeof document !== 'undefined'
    ? document
    : undefined
) {
  if (!doc) return;
  const el = doc.getElementById('toast-portal-popover') as
    | (HTMLElement & { showPopover?: () => void; hidePopover?: () => void })
    | null;
  if (el && typeof el.showPopover === 'function') {
    try {
      const isAlreadyOpen = typeof el.matches === 'function' && el.matches(':popover-open');
      if (isAlreadyOpen) {
        if (doc.querySelector('dialog[open]') && typeof el.hidePopover === 'function') {
          el.hidePopover();
          el.showPopover();
        }
      } else {
        el.showPopover();
      }
    } catch {
      // Ignorar fallo de re-apertura en navegador sin soporte
    }
  }
}

export function useNotificaciones() {
  const value = useMemo<ToastContextType>(
    () => ({
      showToast: (item) => {
        bringToastPortalToFront();
        const toastId = `${item.type}:${item.title}:${item.message || ''}`;
        const opts = {
          id: toastId,
          description: item.message,
          duration: item.duration ?? (item.type === 'error' ? 12000 : item.type === 'warning' ? 6000 : 3500)
        };
        if (item.type === 'success') return sonnerToast.success(item.title, opts);
        if (item.type === 'error') {
          return sonnerToast.error(item.title, {
            ...opts,
            action: {
              label: '📋 Copiar reporte',
              onClick: () => copyErrorReport(item.title, item.message)
            }
          });
        }
        if (item.type === 'warning') return sonnerToast.warning(item.title, opts);
        return sonnerToast.info(item.title, opts);
      },
      dismissToast: (id) => sonnerToast.dismiss(id),
      success: (title, message) => {
        bringToastPortalToFront();
        const toastId = `success:${title}:${message || ''}`;
        return sonnerToast.success(title, {
          id: toastId,
          description: message,
          duration: 3500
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

        const shouldEnableCopy = options?.enableCopyReport ?? true;
        const action =
          options?.action ||
          (shouldEnableCopy
            ? {
                label: '📋 Copiar reporte',
                onClick: () => copyErrorReport(title, message, options?.reportData)
              }
            : undefined);

        const toastId = `error:${title}:${message || ''}`;
        return sonnerToast.error(title, {
          id: toastId,
          description: message,
          duration: options?.duration ?? 12000,
          action
        });
      },
      warning: (title, message) => {
        bringToastPortalToFront();
        const toastId = `warning:${title}:${message || ''}`;
        return sonnerToast.warning(title, {
          id: toastId,
          description: message,
          duration: 6000
        });
      },
      info: (title, message) => {
        bringToastPortalToFront();
        const toastId = `info:${title}:${message || ''}`;
        return sonnerToast.info(title, {
          id: toastId,
          description: message,
          duration: 4000
        });
      },
      promise: sonnerToast.promise
    }),
    []
  );
  return value;
}
