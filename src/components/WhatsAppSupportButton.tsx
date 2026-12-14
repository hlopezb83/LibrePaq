import { useState, useEffect, useId, useRef } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { useAuth } from '../context/AuthContext';
import { useFloatingPopoverPosition } from '../hooks/useFloatingPopoverPosition';
import { trackAnalyticsEvent } from '../lib/analytics';
import { ContactoSoporte } from './ContactoSoporte';

// Número oficial de soporte por WhatsApp (10 dígitos con lada México +52)
// Se puede sobreescribir vía variable de entorno VITE_WHATSAPP_SUPPORT_PHONE
export const DEFAULT_WHATSAPP_PHONE =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_WHATSAPP_SUPPORT_PHONE) ||
  '528116362252';

export const MODULE_LABELS: Record<string, string> = {
  '/': 'Tablero Fiscal',
  '/add': 'Bóveda Digital (ADD)',
  '/polizas': 'Pólizas Contables',
  '/cuentas': 'Catálogo de Cuentas',
  '/fiscal-bancos': 'Bancos, DIOT y Fiscal',
  '/reportes': 'Estados Financieros',
  '/ajustes': 'Configuración y Empresa',
  '/despacho': 'Monitor Despacho',
  '/admin': 'Consola de Administración'
};

interface WhatsAppSupportButtonProps {
  phoneNumber?: string;
  variant?: 'floating' | 'inline';
}

export function useContactoSoporte({
  phoneNumber = DEFAULT_WHATSAPP_PHONE,
  variant = 'floating'
}: WhatsAppSupportButtonProps) {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const popoverId = `whatsapp-support-popover-${safeId}`;
  const anchorName = `--wa-anchor-${safeId}`;
  const [isOpen, setIsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const routerState = useRouterState();
  const currentPath = routerState?.location?.pathname || '/';
  const { user } = useAuth();

  const closePopover = (restoreFocus: boolean) => {
    popoverRef.current?.hidePopover?.();
    setIsOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerBtnRef.current?.focus());
    }
  };

  useEffect(() => {
    const popoverEl = popoverRef.current;
    if (!popoverEl) return;

    const handleToggle = (event: Event) => {
      const toggleEvent = event as Event & { newState?: string };
      const nextOpen = toggleEvent.newState === 'open';
      setIsOpen(nextOpen);
      if (nextOpen) {
        requestAnimationFrame(() => closeBtnRef.current?.focus());
      }
    };

    popoverEl.addEventListener('toggle', handleToggle);
    return () => popoverEl.removeEventListener('toggle', handleToggle);
  }, []);

  useFloatingPopoverPosition({
    triggerRef: triggerBtnRef,
    popoverRef,
    isOpen,
    placement: 'top-end',
    offset: 8,
    fallbackWidth: (vw, pad) => Math.min(320, vw - pad * 2),
    fallbackHeight: 320
  });

  const isPublic = currentPath === '/landing' || currentPath === '/privacy' || currentPath === '/terms' || currentPath === '/reset-password' || (!user && currentPath === '/');
  const moduleName = MODULE_LABELS[currentPath] || 'LibrePaq Pro';

  const defaultMessage = isPublic
    ? 'Hola LibrePaq Pro 👋, estoy navegando en librepaq.com y me gustaría más información para mi despacho contable o empresa.'
    : `Hola Soporte LibrePaq Pro 👋, requiero asistencia con mi cuenta${user?.email ? ` (${user.email})` : ''} en el módulo ${moduleName}.`;

  const cleanPhone = phoneNumber.replace(/\D/g, '');
  const whatsappUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(defaultMessage)}`;

  const handleOpenChat = () => {
    trackAnalyticsEvent('click_whatsapp_support', {
      path: currentPath,
      user_email: user?.email || 'anonimo',
      phone: cleanPhone
    });
    window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
    closePopover(false);
  };

  const isInline = variant === 'inline';

  return {
    popoverId, anchorName, isOpen, popoverRef, triggerBtnRef, closeBtnRef, closePopover,
    isPublic, handleOpenChat, isInline
  };
}

export function WhatsAppSupportButton(props: WhatsAppSupportButtonProps) {
  const estado = useContactoSoporte(props);
  return <ContactoSoporte {...estado} />;
}
