import { Crown, LogOut, CheckCircle2 } from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import { DEFAULT_WHATSAPP_PHONE } from '../WhatsAppSupportButton';
import { useAuth } from '../../context/AuthContext';
import type { PlatformRole } from '../../shared/admin-types';
import { IconButton, StatusBadge, type BadgeTone } from '../ui';

interface ExecutiveTopHeaderProps {
  user: User | null;
  onSignOut: () => void;
  isSigningOut?: boolean;
}

function getExecutiveRoleMeta(role: PlatformRole): {
  shortTitle: string;
  badgeLabel: string;
  badgeTone: BadgeTone;
} {
  if (role === 'SUPERADMIN') {
    return {
      shortTitle: 'Consola del Propietario',
      badgeLabel: 'PROPIETARIO',
      badgeTone: 'amber'
    };
  }
  if (role === 'BILLING_OPS') {
    return {
      shortTitle: 'Operaciones y Cuotas',
      badgeLabel: 'OPERACIONES',
      badgeTone: 'emerald'
    };
  }
  return {
    shortTitle: 'Soporte de Plataforma',
    badgeLabel: 'SOPORTE',
    badgeTone: 'blue'
  };
}

export function ExecutiveTopHeader({ user, onSignOut, isSigningOut = false }: ExecutiveTopHeaderProps) {
  const { platformRole } = useAuth();
  const roleMeta = getExecutiveRoleMeta(platformRole);

  return (
    <header className="bg-white/95 backdrop-blur-md border-b border-slate-300/80 px-2.5 sm:px-5 py-1.5 shadow-2xs no-print min-h-[42px]">
      <div className="max-w-[1800px] mx-auto flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-amber-50 border border-amber-300 text-amber-700 flex items-center justify-center shrink-0 shadow-2xs">
            <Crown className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-xs font-black text-slate-900 tracking-tight truncate">
                <span className="hidden sm:inline">LibrePaq Pro • </span>{roleMeta.shortTitle}
              </span>
              <StatusBadge tone={roleMeta.badgeTone} shape="tag" className="shrink-0">
                {roleMeta.badgeLabel}
              </StatusBadge>
            </div>
            <p className="hidden md:block text-[10px] text-slate-600 truncate">
              Gobernanza global, clientes y monitoreo de producción librepaq.com
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="hidden lg:flex items-center gap-2">
            <StatusBadge tone="emerald">Entorno Producción</StatusBadge>
            <StatusBadge tone="blue" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>
              Servicio en Línea
            </StatusBadge>
            <span title={`Soporte WhatsApp: +${DEFAULT_WHATSAPP_PHONE}`} className="inline-flex">
              <StatusBadge tone="purple">WhatsApp: +{DEFAULT_WHATSAPP_PHONE}</StatusBadge>
            </span>
          </div>

          <div className="h-6 w-px bg-slate-200 hidden sm:block" aria-hidden="true" />

          <div className="flex items-center gap-2">
            <div
              aria-hidden="true"
              className="w-7 h-7 rounded-lg bg-amber-500 text-slate-950 font-black text-xs flex items-center justify-center shrink-0 shadow-2xs"
            >
              {(user?.user_metadata?.full_name || user?.email || 'AD').slice(0, 2).toUpperCase()}
            </div>
            <div className="hidden sm:block text-left min-w-0">
              <p className="text-xs font-bold text-slate-900 leading-tight truncate max-w-[180px]">
                {user?.user_metadata?.full_name || 'Administrador'}
              </p>
              <p className="text-[10px] text-slate-600 font-mono min-w-0 max-w-[180px] truncate">
                {user?.email || 'admin@librepaq.com'}
              </p>
            </div>

            <IconButton
              size="md"
              variant="ghost"
              loading={isSigningOut}
              onClick={onSignOut}
              title={isSigningOut ? 'Cerrando sesión...' : 'Cerrar Sesión de Administrador'}
              ariaLabel={isSigningOut ? 'Cerrando sesión de administrador' : 'Cerrar Sesión de Administrador'}
              icon={<LogOut className="w-4 h-4" aria-hidden="true" />}
              className="hover:text-red-700! hover:bg-red-50! border border-transparent hover:border-red-200 ml-1"
            />
          </div>
        </div>
      </div>
    </header>
  );
}
