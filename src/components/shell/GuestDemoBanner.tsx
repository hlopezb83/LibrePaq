import { ArrowRight, FlaskConical, LogOut, Sparkles } from 'lucide-react';
import { Button } from '../ui';

interface GuestDemoBannerProps {
  isGuest: boolean;
  onOpenAuth: () => void;
  onSignOut: () => void;
  isSigningOut?: boolean;
}

export function GuestDemoBanner({
  isGuest,
  onOpenAuth,
  onSignOut,
  isSigningOut = false
}: GuestDemoBannerProps) {
  if (!isGuest) return null;

  return (
    <aside
      aria-label="Aviso de Empresa Ejemplo en Vivo"
      className="bg-gradient-to-r from-amber-400 via-amber-400 to-amber-500 text-slate-950 px-3 py-1.5 sm:px-5 sm:py-2 text-xs font-bold shadow-sm no-print z-30"
    >
      <div className="max-w-[1800px] mx-auto flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-5 h-5 rounded-full bg-slate-950 text-amber-300 flex items-center justify-center shrink-0">
            <FlaskConical className="w-3 h-3" aria-hidden="true" />
          </div>
          <p className="truncate text-slate-950">
            <span>Empresa Ejemplo Interactiva</span>
            <span className="hidden sm:inline font-normal text-slate-900">
              {' '}— Explora módulos, pólizas y balanza con datos de muestra.
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 ml-auto">
          <Button
            variant="primary"
            size="sm"
            onClick={onOpenAuth}
            leftIcon={<Sparkles className="w-3 h-3 text-yellow-300" aria-hidden="true" />}
            rightIcon={<ArrowRight className="w-3 h-3" aria-hidden="true" />}
            className="font-extrabold text-[11px] py-1!"
          >
            Crear Mi Cuenta Gratis ($0)
          </Button>

          <Button
            variant="ghost"
            size="sm"
            loading={isSigningOut}
            onClick={onSignOut}
            aria-label={isSigningOut ? 'Saliendo de la Empresa Ejemplo' : 'Salir de la Empresa Ejemplo'}
            title={isSigningOut ? 'Saliendo de la Empresa Ejemplo...' : 'Salir de la Empresa Ejemplo'}
            leftIcon={<LogOut className="w-3 h-3" aria-hidden="true" />}
            className="text-slate-950! hover:text-black! hover:bg-black/10! text-[11px] px-1.5! py-1!"
          >
            <span className="hidden sm:inline">{isSigningOut ? 'Saliendo...' : 'Salir'}</span>
          </Button>
        </div>
      </div>
    </aside>
  );
}
