import { useRef, useState } from 'react';
import {
  Briefcase,
  ChevronDown,
  Cloud,
  Eye,
  Lock,
  LockOpen,
  LogOut,
  Plus
} from 'lucide-react';
import type { Company } from '../../shared/types';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';
import type { User } from '@supabase/supabase-js';
import { useOptionalCompany } from '../../context/CompanyContext';
import { PeriodLockConfirmDialog } from './PeriodLockConfirmDialog';
import { AppShellTopHeaderPeriod } from './AppShellTopHeaderPeriod';
import { getCompanyInitials } from '../company-switcher/companyThemes';
import { Button, Kbd, StatusBadge } from '../ui';

interface AppShellTopHeaderProps {
  workspaceName?: string;
  activeCompany: Company | null;
  currentTheme: { bg: string; text: string; border: string };
  onOpenCompanySwitcher: () => void;
  onOpenNewCompany: () => void;
  onOpenAuth: () => void;
  stepPeriod: (delta: number) => void;
  updatePeriod: (year: number, period: number) => void;
  isPeriodLocked: boolean;
  isTogglingLock: boolean;
  onTogglePeriodLock: (nextLocked: boolean) => void | Promise<unknown>;
  pendingCfdisCount?: number;
  unreconciledBankLinesCount?: number;
  isReadOnlyClient?: boolean;
  effectiveCompanyRole?: DespachoRole | 'OWNER' | null;
  user: User | null;
  onSignOut: () => void;
  isSigningOut?: boolean;
}

export function AppShellTopHeader({
  workspaceName,
  activeCompany,
  currentTheme,
  onOpenCompanySwitcher,
  onOpenNewCompany,
  onOpenAuth,
  stepPeriod,
  updatePeriod,
  isPeriodLocked,
  isTogglingLock,
  onTogglePeriodLock,
  pendingCfdisCount = 0,
  unreconciledBankLinesCount = 0,
  isReadOnlyClient = false,
  effectiveCompanyRole = null,
  user,
  onSignOut,
  isSigningOut = false
}: AppShellTopHeaderProps) {
  const companyCtx = useOptionalCompany();
  const isReadOnlyBlocked = isReadOnlyClient || Boolean(companyCtx?.isReadOnlySupportMode);
  const lockConfirmDialogRef = useRef<HTMLDialogElement>(null);
  const [isLockConfirmOpen, setIsLockConfirmOpen] = useState(false);
  const canTogglePeriodLock =
    !isReadOnlyBlocked &&
    (effectiveCompanyRole === 'OWNER' ||
      effectiveCompanyRole === 'SOCIO' ||
      effectiveCompanyRole === 'CONTADOR');

  const companyInitials = activeCompany ? getCompanyInitials(activeCompany.name) : '';
  const isConnectedCloudUser = Boolean(user && !user.user_metadata?.is_guest);
  const wsLabel = workspaceName || 'Despacho Contable';
  const wsPrefixMatch = /^(Despacho Contable\s*[—-]\s*)(.+)$/i.exec(wsLabel);
  const lockTitle = !canTogglePeriodLock
    ? 'Solo un Contador o Socio puede bloquear o reabrir periodos fiscales'
    : isTogglingLock
    ? 'Actualizando candado de periodo…'
    : isPeriodLocked
    ? 'Periodo bloqueado contra cambios. Clic para reabrir periodo.'
    : 'Periodo abierto para captura. Clic para bloquear tras presentar declaración mensual.';

  return (
    <header className="@container bg-white/95 backdrop-blur-md border-b border-slate-300/80 px-2 sm:px-3.5 pt-[max(0.375rem,env(safe-area-inset-top))] pb-1.5 shadow-2xs no-print">
      <div className="max-w-[1800px] mx-auto flex flex-wrap @[640px]:flex-nowrap items-center justify-between gap-1.5">
        {/* Despacho y Conmutador de Empresa Activa */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {activeCompany ? (
            <button
              type="button"
              onClick={onOpenCompanySwitcher}
              title={`Empresa cliente: ${activeCompany.name} (${activeCompany.rfc}) · Despacho: ${workspaceName || 'Mi Despacho'} (Atajo: Ctrl+E)`}
              aria-label={`Empresa cliente activa: ${activeCompany.name}, RFC: ${activeCompany.rfc}. Despacho: ${workspaceName || 'Mi Despacho'}. Presiona para cambiar de empresa (Ctrl+E)`}
              className="w-full @[600px]:w-auto @[600px]:max-w-full flex items-center gap-2 bg-slate-50 hover:bg-white border border-slate-300/90 hover:border-blue-500 hover:shadow-xs rounded-xl px-2 py-1 transition-[background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] touch-manipulation group cursor-pointer text-left min-w-0"
            >
              <div
                aria-hidden="true"
                className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg ${currentTheme.bg} ${currentTheme.text} font-mono font-bold text-[11px] flex items-center justify-center shrink-0 shadow-2xs border ${currentTheme.border}`}
              >
                {companyInitials}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 truncate">
                    {wsPrefixMatch ? (
                      <>
                        <span className="hidden sm:inline">{wsPrefixMatch[1]}</span>
                        {wsPrefixMatch[2]}
                      </>
                    ) : (
                      wsLabel
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 min-w-0 mt-0.5">
                  <span className="text-xs font-bold text-slate-900 truncate group-hover:text-blue-800 transition-colors duration-150 leading-tight">
                    {activeCompany.name}
                  </span>
                  <span className="font-mono text-[11px] font-bold text-slate-800 bg-white px-1.5 py-0.5 rounded border border-slate-300/90 shadow-2xs shrink-0 inline-flex items-center gap-0.5">
                    <span className="hidden @[840px]:inline text-[11px] font-semibold text-slate-600 uppercase">RFC</span>
                    <span>{activeCompany.rfc}</span>
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1 pl-1.5 border-l border-slate-200 text-slate-500 group-hover:text-blue-700 shrink-0">
                <span className="hidden @[840px]:inline text-[11px] font-bold text-slate-600 group-hover:text-blue-700">
                  Cambiar
                </span>
                <Kbd className="hidden @[1280px]:inline">Ctrl+E</Kbd>
                <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </div>
            </button>
          ) : (
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-2 py-1 min-w-0 flex-1 @[600px]:flex-initial">
                <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-blue-100 text-blue-700 border border-blue-200 flex items-center justify-center shrink-0">
                  <Briefcase className="w-3.5 h-3.5" aria-hidden="true" />
                </div>
                <div className="min-w-0 max-w-[180px] sm:max-w-[240px]">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-blue-700 leading-tight">
                    Despacho Activo
                  </span>
                  <span className="block text-xs font-bold text-slate-900 truncate leading-tight">
                    {wsPrefixMatch ? (
                      <>
                        <span className="hidden sm:inline">{wsPrefixMatch[1]}</span>
                        {wsPrefixMatch[2]}
                      </>
                    ) : (
                      workspaceName || 'Mi Despacho Contable'
                    )}
                  </span>
                </div>
              </div>

              {!isReadOnlyBlocked && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={onOpenNewCompany}
                  aria-label="Dar de alta nueva empresa"
                  title="Dar de alta nueva empresa"
                  leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  <span className="hidden @[440px]:inline">Nueva Empresa</span>
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Controles Superiores: Periodo, Candado y Sesión */}
        <div
          className={`flex flex-wrap items-center gap-1 sm:gap-1.5 min-w-0 ${
            activeCompany
              ? 'w-full @[640px]:w-auto justify-between @[640px]:justify-end'
              : 'ml-auto shrink-0'
          }`}
        >
          {isReadOnlyClient && effectiveCompanyRole === 'CLIENTE_LECTURA' && (
            <span title="Acceso de Cliente (Solo lectura)" className="inline-flex shrink-0">
              <StatusBadge
                tone="sky"
                icon={<Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
              >
                <span className="sr-only @[840px]:not-sr-only">Solo lectura</span>
              </StatusBadge>
            </span>
          )}

          {activeCompany?.currentPeriod === 13 && (
            <StatusBadge
              tone="amber"
              icon={<Lock className="w-3 h-3" aria-hidden="true" />}
            >
              <span className="hidden @[960px]:inline">MODO CIERRE ANUAL (P13)</span>
              <span className="@[960px]:hidden">P13</span>
            </StatusBadge>
          )}

          {activeCompany && (
            <AppShellTopHeaderPeriod
              currentPeriod={activeCompany.currentPeriod}
              currentYear={activeCompany.currentYear}
              stepPeriod={stepPeriod}
              updatePeriod={updatePeriod}
            />
          )}

          <div className="flex items-center gap-1 shrink-0">
            {activeCompany && (
              <span title={lockTitle} className="inline-flex shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={isTogglingLock}
                  disabled={!canTogglePeriodLock}
                  aria-pressed={isPeriodLocked}
                  onClick={() => {
                    if (canTogglePeriodLock) setIsLockConfirmOpen(true);
                  }}
                  aria-label={isPeriodLocked ? 'Reabrir periodo contable' : 'Bloquear periodo contable'}
                  leftIcon={
                    isPeriodLocked ? (
                      <Lock className="w-3.5 h-3.5 text-amber-800" aria-hidden="true" />
                    ) : (
                      <LockOpen className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    )
                  }
                  className={`px-1.5! @[420px]:px-2! py-1! rounded-xl! ${
                    isPeriodLocked
                      ? 'bg-amber-100! text-amber-900! border-amber-300! hover:bg-amber-200!'
                      : 'bg-emerald-50! text-emerald-800! border-emerald-200! hover:bg-emerald-100!'
                  }`}
                >
                  <span className="hidden @[840px]:inline">
                    {isPeriodLocked ? 'Cerrado' : 'Abierto'}
                  </span>
                </Button>
              </span>
            )}

            {isConnectedCloudUser && user ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onOpenAuth}
                  aria-label="Ver perfil y estado de conexión de tu Despacho"
                  title={`Despacho conectado: ${user.email}. Clic para ver perfil.`}
                  leftIcon={<Cloud className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />}
                  rightIcon={<span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />}
                  className="px-1.5! @[420px]:px-2! py-1! rounded-xl!"
                >
                  <span className="hidden @[960px]:inline truncate max-w-[120px]">
                    {user.user_metadata?.full_name || user.email?.split('@')[0]}
                  </span>
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={isSigningOut}
                  onClick={onSignOut}
                  title={isSigningOut ? 'Cerrando sesión…' : 'Cerrar sesión'}
                  aria-label={isSigningOut ? 'Cerrando sesión' : 'Cerrar sesión'}
                  leftIcon={<LogOut className="w-3.5 h-3.5" aria-hidden="true" />}
                  className="px-1.5! @[420px]:px-2! py-1! rounded-xl! hover:bg-red-50! hover:border-red-300! hover:text-red-700!"
                >
                  <span className="hidden @[920px]:inline">{isSigningOut ? 'Saliendo…' : 'Salir'}</span>
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={onOpenAuth}
                aria-label="Iniciar sesión"
                leftIcon={<Cloud className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />}
                className="py-1! rounded-xl!"
              >
                <span className="hidden @[840px]:inline">Iniciar Sesión</span>
              </Button>
            )}
          </div>
        </div>
      </div>
      {activeCompany && (
        <PeriodLockConfirmDialog
          dialogRef={lockConfirmDialogRef}
          isOpen={isLockConfirmOpen}
          isPeriodLocked={isPeriodLocked}
          companyName={activeCompany.name}
          companyRfc={activeCompany.rfc}
          period={activeCompany.currentPeriod}
          year={activeCompany.currentYear}
          isPending={isTogglingLock}
          pendingCfdisCount={pendingCfdisCount}
          unreconciledBankLinesCount={unreconciledBankLinesCount}
          onCancel={() => setIsLockConfirmOpen(false)}
          onConfirm={async () => {
            try {
              await onTogglePeriodLock(!isPeriodLocked);
              setIsLockConfirmOpen(false);
            } catch {
              // Error toast handled by mutation; keep dialog open for retry/cancel
            }
          }}
        />
      )}
    </header>
  );
}
