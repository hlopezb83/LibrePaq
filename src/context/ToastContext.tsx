import React, { createContext, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Toaster, toast as sonnerToast } from 'sonner';
import { useNotificaciones } from './useNotificaciones';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  duration?: number;
}

export interface ToastErrorOptions {
  description?: string;
  reportData?: unknown;
  action?: {
    label: string;
    onClick: () => void;
  };
  duration?: number;
  enableCopyReport?: boolean;
}

export interface ToastContextType {
  showToast: (toast: Omit<ToastItem, 'id'>) => string | number;
  dismissToast: (id?: string | number) => void;
  success: (title: string, message?: string) => string | number;
  error: (
    title: string,
    messageOrOptions?: string | ToastErrorOptions,
    maybeOptions?: ToastErrorOptions
  ) => string | number;
  warning: (title: string, message?: string) => string | number;
  info: (title: string, message?: string) => string | number;
  promise: typeof sonnerToast.promise;
}
export { bringToastPortalToFront } from './useNotificaciones';

const ToastContext = createContext<ToastContextType | undefined>(undefined);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const value = useNotificaciones();

  const [portalNode, setPortalNode] = useState<HTMLElement | null>(null);

  useEffect(() => {
    let el = document.getElementById('toast-portal-popover');
    if (!el && typeof document !== 'undefined') {
      el = document.createElement('div');
      el.id = 'toast-portal-popover';
      el.setAttribute('popover', 'manual');
      document.body.appendChild(el);
    }
    if (el && typeof (el as HTMLElement & { showPopover?: () => void }).showPopover === 'function') {
      try {
        (el as HTMLElement & { showPopover: () => void }).showPopover();
      } catch {
        // Ignorado si ya está abierto o si no tiene soporte
      }
    }
    setPortalNode(el);
  }, []);

  const toasterElement = (
    <Toaster
      position="top-right"
      offset={{ top: 16, right: 16 }}
      mobileOffset={{ top: 12, right: 12, left: 12 }}
      gap={12}
      richColors
      closeButton
      hotkey={['altKey', 'KeyT']}
      expand={true}
      visibleToasts={3}
      toastOptions={{
        closeButtonAriaLabel: 'Cerrar notificación',
        className: 'font-sans text-xs font-semibold shadow-xl rounded-2xl border border-slate-200/90 dark:border-slate-700/80',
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

export function useToast(): ToastContextType {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast debe ser utilizado dentro de un ToastProvider');
  }
  return context;
}

export { sonnerToast as toast };
