import { Link } from '@tanstack/react-router';
import { ArrowRight, FlaskConical } from 'lucide-react';
import { Button, getButtonClasses } from '../../components/ui';
import type { usePresentacion } from './LandingHeroSection';

export function AccionesDeInicio(estado: ReturnType<typeof usePresentacion>) {
  const {
    onOpenAuth, onOpenDemo, isOpeningDemo, hasRealSession
  } = estado;
  return (
    <>
      <div className="mt-5 sm:mt-6 flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4">
        {hasRealSession ? (
          <Link
            to="/"
            className={getButtonClasses(
              'primary',
              'lg',
              'w-full sm:w-auto px-6 sm:px-8 py-3 sm:py-3.5 font-extrabold text-sm sm:text-base shadow-xl shadow-blue-600/25 gap-2.5 group'
            )}
          >
            <span>Ir a Mi Despacho</span>
            <ArrowRight className="w-4 sm:w-5 h-4 sm:h-5 [@media(hover:hover)_and_(pointer:fine)]:group-hover:translate-x-1 transition-transform shrink-0" aria-hidden="true" />
          </Link>
        ) : (
          <>
            <Button
              variant="primary"
              size="lg"
              onClick={onOpenAuth}
              rightIcon={<ArrowRight className="w-4 sm:w-5 h-4 sm:h-5 [@media(hover:hover)_and_(pointer:fine)]:group-hover:translate-x-1 transition-transform shrink-0" aria-hidden="true" />}
              className="w-full sm:w-auto px-6 sm:px-8 py-3 sm:py-3.5 font-extrabold text-sm sm:text-base shadow-xl shadow-blue-600/25 gap-2.5 group"
            >
              <span>Crear Mi Cuenta Sin Costo</span>
            </Button>

            <Button
              variant="ghost"
              size="md"
              loading={isOpeningDemo}
              title={isOpeningDemo ? 'Preparando entorno demo en vivo…' : undefined}
              onClick={onOpenDemo}
              leftIcon={<FlaskConical className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />}
              className="w-full sm:w-auto px-4 py-2.5 text-slate-600 hover:text-blue-700 font-semibold text-sm"
            >
              <span>
                {isOpeningDemo ? 'Abriendo Demo en Vivo…' : 'Explorar Demo en Vivo (Sin Registro)'}
              </span>
            </Button>
          </>
        )}
      </div>
    </>
  );
}
