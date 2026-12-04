import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowRight, LogOut, Sparkles } from 'lucide-react';
import { LibrePaqLogo } from '../../components/LibrePaqLogo';
import { Button, StatusBadge, getButtonClasses } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import type { User } from '@supabase/supabase-js';

interface LandingNavbarProps {
  user: User | null;
  onOpenAuth: () => void;
  onOpenSignIn?: () => void;
}

export function LandingNavbar({ user, onOpenAuth, onOpenSignIn }: LandingNavbarProps) {
  const { signOut } = useAuth();
  const [isSigningOut, setIsSigningOut] = useState(false);

  const handleSignOut = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await signOut();
    } finally {
      setIsSigningOut(false);
    }
  };

  return (
    <header className="relative lg:sticky lg:top-0 z-40 w-full backdrop-blur-md bg-white/95 border-b border-slate-200/80 shadow-xs transition-all">
      <div className="max-w-7xl mx-auto px-2 min-[420px]:px-4 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-1.5 sm:gap-2">
        <div className="flex items-center gap-4 xl:gap-6 min-w-0">
          <Link
            to="/"
            aria-label="Inicio LibrePaq Pro"
            className="flex items-center group focus-visible:outline-2 focus-visible:outline-blue-600 focus-visible:outline-offset-2 rounded-xl p-0.5 shrink sm:shrink-0 min-w-0"
          >
            <div className="min-[420px]:hidden">
              <LibrePaqLogo
                variant="horizontal"
                size="xs"
                theme="light"
                showSubtitle={false}
              />
            </div>
            <div className="hidden min-[420px]:block sm:hidden">
              <LibrePaqLogo
                variant="horizontal"
                size="xs"
                theme="light"
                badge="PRO"
                showSubtitle={false}
              />
            </div>
            <div className="hidden sm:block shrink-0">
              <LibrePaqLogo variant="horizontal" size="md" theme="light" badge="PRO" />
            </div>
          </Link>

          {/* Menú de navegación desktop */}
          <nav aria-label="Navegación principal" className="hidden lg:flex items-center gap-3.5 xl:gap-5 text-sm font-semibold text-slate-700">
            <a href="#comparativa" className="hover:text-blue-600 transition-colors flex items-center gap-1.5 whitespace-nowrap">
              <span>vs. CONTPAQi®</span>
              <StatusBadge tone="blue" shape="tag">
                Alternativa
              </StatusBadge>
            </a>
            <a href="#caracteristicas" className="hover:text-blue-600 transition-colors whitespace-nowrap">
              Módulos Fiscales
            </a>
            <a href="#mod-anual-605" className="hover:text-blue-600 transition-colors flex items-center gap-1.5 whitespace-nowrap">
              <span>Anual 605</span>
              <StatusBadge tone="emerald" shape="tag">
                Nuevo
              </StatusBadge>
            </a>
            <a href="#calculadora" className="hover:text-blue-600 transition-colors flex items-center gap-1.5 whitespace-nowrap">
              <span>Calculadora</span>
              <StatusBadge tone="emerald" shape="tag">
                Ahorro
              </StatusBadge>
            </a>
            <a href="#precios" className="hover:text-blue-600 transition-colors flex items-center gap-1.5 whitespace-nowrap">
              <span>Planes</span>
              <StatusBadge tone="amber" shape="tag">
                $0 MXN
              </StatusBadge>
            </a>
            <a href="#faq" className="hover:text-blue-600 transition-colors whitespace-nowrap">
              Preguntas
            </a>
          </nav>
        </div>

        {/* Botones claros de Iniciar Sesión vs Crear Cuenta Gratis */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {user ? (
            <div className="flex items-center gap-1.5 sm:gap-2.5">
              <StatusBadge
                tone="emerald"
                dot
                className="hidden 2xl:inline-flex font-mono px-3 py-1 truncate max-w-[180px]"
              >
                Conectado: {user.email?.split('@')[0]}
              </StatusBadge>
              <Link
                to="/"
                className={getButtonClasses(
                  'primary',
                  'md',
                  'min-h-[40px] px-2.5 sm:px-4 py-1.5 sm:py-2 font-bold text-xs sm:text-sm shadow-md shadow-blue-500/20 group'
                )}
              >
                <span className="hidden sm:inline">Ir a Mi Despacho</span>
                <span className="sm:hidden">Mi Despacho</span>
                <ArrowRight className="w-3.5 sm:w-4 h-3.5 sm:h-4 group-hover:translate-x-0.5 transition-transform shrink-0" aria-hidden="true" />
              </Link>
              <Button
                variant="secondary"
                size="md"
                loading={isSigningOut}
                onClick={() => void handleSignOut()}
                aria-label={isSigningOut ? 'Cerrando sesión...' : 'Cerrar sesión'}
                leftIcon={<LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />}
                className="min-h-[40px] p-2 sm:px-3 sm:py-2 hover:border-red-400 hover:bg-red-50 hover:text-red-700 font-bold"
              >
                <span className="hidden md:inline">
                  {isSigningOut ? 'Saliendo...' : 'Cerrar Sesión'}
                </span>
              </Button>
            </div>
          ) : (
            <>
              <Button
                variant="ghost"
                size="md"
                onClick={onOpenSignIn ?? onOpenAuth}
                className="min-h-[40px] px-2 min-[420px]:px-2.5 sm:px-3 py-1.5 sm:py-2 text-slate-700 hover:text-slate-950 text-xs sm:text-sm whitespace-nowrap"
              >
                <span className="hidden min-[390px]:inline">Iniciar Sesión</span>
                <span className="min-[390px]:hidden">Ingresar</span>
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={onOpenAuth}
                leftIcon={<Sparkles className="w-3.5 h-3.5 text-yellow-300 shrink-0" aria-hidden="true" />}
                rightIcon={<ArrowRight className="hidden min-[380px]:block w-3.5 sm:w-4 h-3.5 sm:h-4 group-hover:translate-x-0.5 transition-transform shrink-0" aria-hidden="true" />}
                className="min-h-[40px] px-2.5 min-[420px]:px-3 sm:px-4 py-1.5 sm:py-2 font-bold text-xs sm:text-sm shadow-md shadow-blue-600/20 group whitespace-nowrap"
              >
                <span className="hidden sm:inline">Crear Cuenta ($0 Gratis)</span>
                <span className="sm:hidden font-extrabold">Probar Gratis</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Cinta compacta de secciones en móvil / tablet */}
      <nav
        aria-label="Secciones de la página"
        className="lg:hidden border-t border-slate-100 bg-slate-50/80 px-2.5 py-1 flex flex-wrap items-center justify-center sm:justify-start gap-x-1.5 gap-y-0.5 text-[11px] font-semibold text-slate-700"
      >
        <a href="#comparativa" className="hover:text-blue-700 whitespace-nowrap py-1.5 px-1.5 rounded-lg">vs. CONTPAQi®</a>
        <a href="#caracteristicas" className="hover:text-blue-700 whitespace-nowrap py-1.5 px-1.5 rounded-lg">Módulos</a>
        <a href="#mod-anual-605" className="hover:text-blue-700 whitespace-nowrap py-1.5 px-1.5 rounded-lg">Anual 605</a>
        <a href="#calculadora" className="hover:text-blue-700 whitespace-nowrap py-1.5 px-1.5 rounded-lg">Calculadora</a>
        <a href="#precios" className="hover:text-blue-700 whitespace-nowrap py-1.5 px-1.5 rounded-lg">Planes ($0)</a>
        <a href="#faq" className="hover:text-blue-700 whitespace-nowrap py-1.5 px-1.5 rounded-lg">Preguntas</a>
      </nav>
    </header>
  );
}
