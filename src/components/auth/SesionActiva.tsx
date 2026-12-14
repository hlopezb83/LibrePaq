import type { User } from '@supabase/supabase-js';
import { ArrowRight, LogOut } from 'lucide-react';
import { Button } from '../ui';

interface AuthActiveSessionPanelProps {
  user: User;
  loading: boolean;
  onNavigateToDashboard?: () => void;
  onSignOut: () => void;
}

export function AuthActiveSessionPanel({
  user,
  loading,
  onNavigateToDashboard,
  onSignOut
}: AuthActiveSessionPanelProps) {
  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-[#111C35] border border-blue-900/50 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-blue-700 text-white font-bold flex items-center justify-center text-sm shadow-md shrink-0">
            {user.email?.slice(0, 2).toUpperCase() || 'CP'}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-white truncate">
              {user.user_metadata?.full_name || 'Contador Titular'}
            </div>
            <div className="text-[11px] text-slate-300 truncate">{user.email}</div>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-700/60 flex items-center justify-between text-[11px]">
          <span className="text-slate-300">Estado de Conexión:</span>
          <span className="font-mono text-cyan-300 font-semibold flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true" />
            Nube Activa (Cifrado SAT)
          </span>
        </div>
      </div>

      <div className="space-y-2">
        {onNavigateToDashboard && (
          <Button
            variant="primary"
            surface="dark"
            size="lg"
            onClick={onNavigateToDashboard}
            rightIcon={<ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />}
            className="w-full"
          >
            Ir a Mi Despacho Contable
          </Button>
        )}

        <Button
          variant="danger-outline"
          surface="dark"
          size="lg"
          loading={loading}
          onClick={onSignOut}
          leftIcon={<LogOut className="w-3.5 h-3.5" aria-hidden="true" />}
          className="w-full"
        >
          {loading ? 'Cerrando sesión...' : 'Cerrar Sesión del Despacho'}
        </Button>
      </div>
    </div>
  );
}
