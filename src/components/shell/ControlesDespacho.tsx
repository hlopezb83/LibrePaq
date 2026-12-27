import { Cloud, Eye, Lock, LockOpen, LogOut } from 'lucide-react';
import { AppShellTopHeaderPeriod } from './AppShellTopHeaderPeriod';
import { Button, StatusBadge } from '../ui';
import type { useCabecera } from './AppShellTopHeader';

export function ControlesDespacho(estado: ReturnType<typeof useCabecera>) {
  const {
    activeCompany, onOpenAuth, stepPeriod, updatePeriod, isPeriodLocked, isTogglingLock,
    isReadOnlyClient, effectiveCompanyRole, user, onSignOut, isSigningOut,
    setIsLockConfirmOpen, canTogglePeriodLock, isConnectedCloudUser, lockTitle
  } = estado;
  return (
    <>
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
                <span className="text-[11px] font-semibold">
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
              <span className="@[840px]:hidden">Entrar</span>
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
