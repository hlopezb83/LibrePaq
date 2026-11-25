import { Eye, LogOut, ShieldAlert } from 'lucide-react';
import type { SupportImpersonationSession } from '../../shared/admin-types';
import { Button, StatusBadge } from '../ui';

export interface SupportModeBannerProps {
  session: SupportImpersonationSession;
  onExit: () => void;
  isExiting?: boolean;
}

export function SupportModeBanner({ session, onExit, isExiting = false }: SupportModeBannerProps) {
  return (
    <div
      role="region"
      aria-label="Modo Soporte solo lectura"
      className="dark-surface no-print bg-amber-950 text-amber-50 border-b border-amber-700 px-4 py-2.5 shadow-sm"
    >
      <div className="max-w-[1800px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-amber-900 border border-amber-700 text-amber-200 shrink-0">
            <Eye className="w-4 h-4" aria-hidden="true" />
          </span>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
            <span className="font-bold text-amber-100 truncate max-w-[min(260px,65vw)]" title={session.companyName}>
              {session.companyName}
            </span>
            <StatusBadge tone="amber" shape="tag" className="bg-amber-900/90! border-amber-700! text-amber-100!">
              {session.companyRfc}
            </StatusBadge>
            <StatusBadge
              tone="amber"
              icon={<ShieldAlert className="w-3.5 h-3.5 text-amber-200" aria-hidden="true" />}
              className="bg-amber-800/90! border-amber-600! text-amber-50!"
            >
              Solo lectura — Escritura bloqueada
            </StatusBadge>
          </div>
        </div>

        <Button
          variant="secondary"
          size="sm"
          loading={isExiting}
          onClick={onExit}
          leftIcon={<LogOut className="w-3.5 h-3.5" aria-hidden="true" />}
          className="dark-focus-ring bg-amber-100! hover:bg-white! text-amber-950! border-amber-300! font-bold"
        >
          {isExiting ? 'Saliendo...' : 'Salir de Modo Soporte'}
        </Button>
      </div>
    </div>
  );
}
