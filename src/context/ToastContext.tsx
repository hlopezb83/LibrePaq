import React, { createContext, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Toaster, toast as sonnerToast } from 'sonner';
import { useNotificaciones } from './useNotificaciones';

type ToastType = 'success' | 'error' | 'warning' | 'info';

interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastMethodOptions {
  id?: string | number;
  description?: string;
  duration?: number;
  action?: ToastAction;
}

interface ToastItem {
  id?: string | number;
  type: ToastType;
  title: string;
  message?: string;
  duration?: number;
}

export interface ToastErrorOptions {
  id?: string | number;
  description?: string;
  reportData?: unknown;
  action?: ToastAction;
  duration?: number;
  enableCopyReport?: boolean;
}

export interface ToastContextType {
  showToast: (toast: ToastItem) => string | number;
  dismissToast: (id?: string | number) => void;
  success: (
    title: string,
    messageOrOptions?: string | ToastMethodOptions,
    maybeOptions?: ToastMethodOptions
  ) => string | number;
  error: (
    title: string,
    messageOrOptions?: string | ToastErrorOptions,
    maybeOptions?: ToastErrorOptions
  ) => string | number;
  warning: (
    title: string,
    messageOrOptions?: string | ToastMethodOptions,
    maybeOptions?: ToastMethodOptions
  ) => string | number;
  info: (
    title: string,
    messageOrOptions?: string | ToastMethodOptions,
    maybeOptions?: ToastMethodOptions
  ) => string | number;
  promise: typeof sonnerToast.promise;
}
export { bringToastPortalToFront } from './useNotificaciones';

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const value = useNotificaciones();

  const [portalNode, setPortalNode] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    let el = document.getElementById('toast-portal-popover');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast-portal-popover';
      el.setAttribute('popover', 'manual');
      el.dataset.toastCreated = 'true';
      document.body.appendChild(el);
    }
    const prevOwners = Number(el.dataset.toastOwners ?? '0') || 0;
    el.dataset.toastOwners = String(prevOwners + 1);
    const popoverEl = el as HTMLElement & { showPopover?: () => void; hidePopover?: () => void };
    if (typeof popoverEl.showPopover === 'function') {
      try {
        popoverEl.showPopover();
      } catch {
        // Ignorado si ya está abierto o si no tiene soporte
      }
    }
    setPortalNode(el);
    return () => {
      const nextOwners = Math.max(0, (Number(el.dataset.toastOwners ?? '1') || 1) - 1);
      el.dataset.toastOwners = String(nextOwners);
      if (nextOwners === 0) {
        if (typeof popoverEl.hidePopover === 'function') {
          try {
            popoverEl.hidePopover();
          } catch {
            // Ignorado si ya está cerrado o si no tiene soporte
          }
        }
        if (el.dataset.toastCreated === 'true') {
          el.remove();
        }
      }
    };
  }, []);

  const toasterElement = (
    <Toaster
      theme="light"
      position="top-right"
      containerAriaLabel="Notificaciones del sistema"
      offset={{ top: 68, right: 20 }}
      mobileOffset={{ top: 60, right: 12, left: 12 }}
      gap={10}
      richColors
      closeButton
      hotkey={['altKey', 'KeyT']}
      expand={false}
      visibleToasts={3}
      toastOptions={{
        closeButtonAriaLabel: 'Cerrar notificación',
        className: 'font-sans text-xs font-semibold shadow-xl rounded-2xl border border-slate-200/90',
        style: {
          zIndex: 2147483647
        },
        actionButtonStyle: {
          backgroundColor: '#0f172a',
          color: '#ffffff',
          borderRadius: '0.75rem',
          fontWeight: '600',
          padding: '0.375rem 0.75rem'
        }
      }}
    />
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {portalNode ? createPortal(toasterElement, portalNode) : toasterElement}
    </ToastContext.Provider>
  );
}

export function useOptionalToast(): ToastContextType | null {
  return useContext(ToastContext) ?? null;
}

export function useToast(): ToastContextType {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast debe ser utilizado dentro de un ToastProvider');
  }
  return context;
}
