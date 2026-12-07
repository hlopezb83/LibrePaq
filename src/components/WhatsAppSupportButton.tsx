import { useState, useEffect, useId, useRef } from 'react';
import type React from 'react';
import { useRouterState } from '@tanstack/react-router';
import { BookOpen, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { trackAnalyticsEvent } from '../lib/analytics';
import { IconButton } from './ui';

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

export function WhatsAppSupportButton({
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

  useEffect(() => {
    const popoverEl = popoverRef.current;
    if (!popoverEl) return;

    const supportsAnchor =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('position-area: block-start');
    if (supportsAnchor) return;

    const positionPopover = () => {
      const triggerEl = triggerBtnRef.current;
      if (!triggerEl) return;

      const rect = triggerEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const pad = 12;
      const estWidth = popoverEl.offsetWidth > 0 ? popoverEl.offsetWidth : Math.min(320, vw - pad * 2);
      const estHeight = popoverEl.offsetHeight > 0 ? popoverEl.offsetHeight : 320;

      const left = Math.max(pad, Math.min(rect.right - estWidth, vw - estWidth - pad));
      const fitsAbove = rect.top - 8 - estHeight >= pad;
      const top = fitsAbove
        ? rect.top - estHeight - 8
        : Math.max(pad, Math.min(rect.bottom + 8, vh - estHeight - pad));

      popoverEl.style.position = 'fixed';
      popoverEl.style.inset = 'auto';
      popoverEl.style.margin = '0';
      popoverEl.style.left = `${Math.round(left)}px`;
      popoverEl.style.top = `${Math.round(top)}px`;
    };

    const handleBeforeToggle = (event: Event) => {
      const toggleEvent = event as Event & { newState?: string };
      if (toggleEvent.newState !== 'open') return;
      positionPopover();
      requestAnimationFrame(() => {
        if (popoverEl.matches?.(':popover-open')) {
          positionPopover();
        }
      });
    };

    popoverEl.addEventListener('beforetoggle', handleBeforeToggle);
    if (isOpen) {
      positionPopover();
      window.addEventListener('scroll', positionPopover, true);
      window.addEventListener('resize', positionPopover);
    }

    return () => {
      popoverEl.removeEventListener('beforetoggle', handleBeforeToggle);
      if (isOpen) {
        window.removeEventListener('scroll', positionPopover, true);
        window.removeEventListener('resize', positionPopover);
      }
    };
  }, [isOpen]);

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

  const popoverPanel = (
    <div
      ref={popoverRef}
      id={popoverId}
      popover="auto"
      role="dialog"
      aria-label="Ventana de ayuda de WhatsApp"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          closePopover(true);
        }
      }}
      style={{ positionAnchor: anchorName } as React.CSSProperties}
      className="whatsapp-support-popover w-80 max-w-[calc(100dvw-1.5rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto overscroll-contain rounded-2xl bg-white p-3.5 sm:p-4 shadow-2xl border border-slate-200 text-slate-800 font-sans"
    >
      {/* Header del preview */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2.5">
          <div className="relative">
            <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-blue-700 via-blue-600 to-cyan-500 flex items-center justify-center text-white font-bold text-sm shadow-sm">
              LP
            </div>
            <span
              className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white ring-1 ring-emerald-500/20"
              aria-hidden="true"
            />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900 leading-tight">Asesor LibrePaq</p>
            <p className="text-xs text-emerald-700 font-medium flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 inline-block" aria-hidden="true" />
              En línea · Respuesta rápida
            </p>
          </div>
        </div>
        <IconButton
          ref={closeBtnRef}
          size="sm"
          variant="ghost"
          onClick={() => closePopover(true)}
          ariaLabel="Cerrar ventana de WhatsApp"
          icon={<X className="w-4 h-4" aria-hidden="true" />}
        />
      </div>

      {/* Mensaje tipo WhatsApp bubble */}
      <div className="my-3.5 bg-slate-50 border border-slate-100 rounded-xl p-3 text-xs leading-relaxed text-slate-600">
        <p className="font-medium text-slate-800 mb-1">
          {isPublic ? '¿Dudas sobre cómo funciona LibrePaq Pro?' : '¿Tienes alguna duda contable o técnica?'}
        </p>
        <p>
          Escríbenos directamente a WhatsApp y un especialista fiscal te apoyará paso a paso.
        </p>
        <span className="block text-[11px] text-slate-600 text-right mt-1.5">Ahora</span>
      </div>

      <a
        href="/Manual_Usuario_LibrePaq_Pro.pdf"
        target="_blank"
        rel="noopener noreferrer"
        onClick={() =>
          trackAnalyticsEvent('click_user_manual_pdf', {
            location: isPublic ? 'whatsapp_bubble_public' : 'whatsapp_bubble_app'
          })
        }
        className="w-full mb-2 py-2 px-3 bg-slate-100 hover:bg-slate-200/80 text-slate-800 border border-slate-200 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
      >
        <BookOpen className="w-3.5 h-3.5 text-blue-700 shrink-0" aria-hidden="true" />
        Ver Manual de Usuario (PDF)
      </a>

      {/* Botón CTA para abrir WhatsApp */}
      <button
        type="button"
        onClick={handleOpenChat}
        className="w-full py-2.5 px-4 bg-[#25D366] hover:bg-[#20bd5a] active:bg-[#1caa51] text-[#052E16] rounded-xl text-xs font-bold shadow-md shadow-emerald-500/20 hover:shadow-lg hover:shadow-emerald-500/30 flex items-center justify-center gap-2 transition-[background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] touch-manipulation cursor-pointer"
      >
        <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.019 3.287l-.582 2.128 2.182-.573c.978.58 1.911.928 3.145.929 3.178 0 5.767-2.587 5.768-5.766.001-3.187-2.575-5.77-5.764-5.771zm3.392 8.244c-.144.405-.837.774-1.17.824-.299.045-.677.063-1.092-.069-.252-.08-.575-.187-.988-.365-1.739-.751-2.874-2.502-2.961-2.617-.087-.116-.708-.94-.708-1.793s.448-1.273.607-1.446c.159-.173.346-.217.462-.217l.332.006c.106.005.249-.04.39.298.144.347.491 1.2.534 1.288.043.088.072.188.014.304-.058.116-.087.188-.173.289l-.26.304c-.087.086-.177.18-.076.354.101.174.449.741.964 1.201.662.591 1.221.774 1.394.86.174.086.275.072.376-.044.102-.115.434-.506.549-.68.116-.173.232-.144.39-.086.159.058 1.011.477 1.184.564.174.087.289.13.332.203.043.072.043.419-.101.824z" />
        </svg>
        Abrir chat en WhatsApp
      </button>
    </div>
  );

  if (isInline) {
    return (
      <div className="relative inline-flex items-center no-print">
        {popoverPanel}
        <button
          ref={triggerBtnRef}
          type="button"
          popoverTarget={popoverId}
          aria-expanded={isOpen}
          aria-controls={popoverId}
          aria-label={isOpen ? 'Cerrar soporte por WhatsApp' : 'Abrir soporte por WhatsApp'}
          title="Soporte directo por WhatsApp con un especialista fiscal"
          style={{ anchorName } as React.CSSProperties}
          className="erp-touch-target dark-focus-ring inline-flex items-center gap-1.5 min-h-[24px] px-2 py-1 rounded-md bg-[#111C35] hover:bg-slate-800 text-emerald-300 hover:text-emerald-200 border border-emerald-700/60 font-mono text-[11px] font-semibold transition-colors cursor-pointer"
        >
          <svg className="w-3 h-3 fill-current shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.019 3.287l-.582 2.128 2.182-.573c.978.58 1.911.928 3.145.929 3.178 0 5.767-2.587 5.768-5.766.001-3.187-2.575-5.77-5.764-5.771zm3.392 8.244c-.144.405-.837.774-1.17.824-.299.045-.677.063-1.092-.069-.252-.08-.575-.187-.988-.365-1.739-.751-2.874-2.502-2.961-2.617-.087-.116-.708-.94-.708-1.793s.448-1.273.607-1.446c.159-.173.346-.217.462-.217l.332.006c.106.005.249-.04.39.298.144.347.491 1.2.534 1.288.043.088.072.188.014.304-.058.116-.087.188-.173.289l-.26.304c-.087.086-.177.18-.076.354.101.174.449.741.964 1.201.662.591 1.221.774 1.394.86.174.086.275.072.376-.044.102-.115.434-.506.549-.68.116-.173.232-.144.39-.086.159.058 1.011.477 1.184.564.174.087.289.13.332.203.043.072.043.419-.101.824z" />
          </svg>
          <span className="hidden sm:inline">Soporte WhatsApp</span>
          <span className="sm:hidden">WhatsApp</span>
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="Soporte y contacto por WhatsApp"
      className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-[max(0.75rem,env(safe-area-inset-right))] sm:bottom-[max(1rem,env(safe-area-inset-bottom))] sm:right-[max(1rem,env(safe-area-inset-right))] lg:bottom-[max(1.5rem,env(safe-area-inset-bottom))] lg:right-[max(1.5rem,env(safe-area-inset-right))] z-50 no-print"
    >
      {popoverPanel}

      {/* Botón Flotante Principal de WhatsApp */}
      <div className="relative group">
        {/* Tooltip flotante al pasar el mouse o enfocar (cuando el modal está cerrado) */}
        {!isOpen && (
          <div className="absolute right-full top-1/2 -translate-y-1/2 mr-3 pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 hidden md:flex items-center">
            <div className="bg-slate-900/95 text-white text-xs font-semibold py-1.5 px-3 rounded-lg shadow-lg whitespace-nowrap">
              ¿Dudas? Chatea con nosotros
            </div>
            <div className="w-2 h-2 bg-slate-900/95 rotate-45 -ml-1" />
          </div>
        )}

        <button
          ref={triggerBtnRef}
          type="button"
          popoverTarget={popoverId}
          aria-expanded={isOpen}
          aria-controls={popoverId}
          aria-label={isOpen ? 'Cerrar soporte por WhatsApp' : 'Abrir soporte por WhatsApp'}
          style={{ anchorName } as React.CSSProperties}
          className="flex items-center justify-center w-11 h-11 sm:w-12 sm:h-12 lg:w-14 lg:h-14 rounded-full bg-[#25D366] hover:bg-[#20bd5a] text-[#052E16] shadow-xl shadow-emerald-500/30 [@media(hover:hover)_and_(pointer:fine)]:hover:scale-105 active:scale-95 transition-[background-color,box-shadow,transform] duration-200 ease-[var(--ease-out)] focus-visible:outline-2 focus-visible:outline-emerald-800 focus-visible:outline-offset-2 relative z-10 cursor-pointer"
        >
          {/* Icono de WhatsApp */}
          <svg className="w-6 h-6 lg:w-7 lg:h-7 fill-current" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.019 3.287l-.582 2.128 2.182-.573c.978.58 1.911.928 3.145.929 3.178 0 5.767-2.587 5.768-5.766.001-3.187-2.575-5.77-5.764-5.771zm3.392 8.244c-.144.405-.837.774-1.17.824-.299.045-.677.063-1.092-.069-.252-.08-.575-.187-.988-.365-1.739-.751-2.874-2.502-2.961-2.617-.087-.116-.708-.94-.708-1.793s.448-1.273.607-1.446c.159-.173.346-.217.462-.217l.332.006c.106.005.249-.04.39.298.144.347.491 1.2.534 1.288.043.088.072.188.014.304-.058.116-.087.188-.173.289l-.26.304c-.087.086-.177.18-.076.354.101.174.449.741.964 1.201.662.591 1.221.774 1.394.86.174.086.275.072.376-.044.102-.115.434-.506.549-.68.116-.173.232-.144.39-.086.159.058 1.011.477 1.184.564.174.087.289.13.332.203.043.072.043.419-.101.824z" />
          </svg>
        </button>
      </div>
    </aside>
  );
}
