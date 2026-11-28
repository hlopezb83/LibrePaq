import { useEffect } from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';
import type { ErrorComponentProps } from '@tanstack/react-router';
import { captureAppException } from '../lib/sentry';
import { Button, SectionCard, getButtonClasses } from './ui';

/**
 * RootErrorFallback — Previene pantallas blancas (White Screen of Death)
 * Atrapa cualquier fallo no controlado de render en rutas o vistas secundarias.
 */
export function RootErrorFallback({ error, reset }: ErrorComponentProps) {
  useEffect(() => {
    if (error) {
      captureAppException(error, { boundary: 'TanStackRootError' });
    }
  }, [error]);

  const errorMessage = error instanceof Error ? error.message : String(error || 'Error inesperado');

  return (
    <div role="alert" className="m-4 my-8">
      <SectionCard
        as="div"
        className="dark-surface bg-[#0a1120]! border-red-500/30! min-h-[400px] flex flex-col items-center justify-center p-6 text-center"
        bodyClassName="flex flex-col items-center w-full"
      >
        <div className="w-14 h-14 rounded-full bg-red-950/70 border border-red-700/60 flex items-center justify-center mb-4 text-red-300">
          <AlertTriangle className="w-7 h-7" aria-hidden="true" />
        </div>
        <h2 className="text-xl font-bold text-slate-100 mb-2">
          Interrupción en el Módulo Contable
        </h2>
        <p className="text-sm text-slate-300 max-w-md mb-4">
          Ocurrió un error inesperado al procesar la información. Tus datos locales o borradores previos siguen resguardados.
        </p>

        <details className="max-w-lg w-full mb-6 text-left p-3 bg-slate-950/90 rounded-lg border border-slate-800">
          <summary className="text-xs font-semibold text-slate-200 cursor-pointer select-none">
            Ver detalle técnico del error
          </summary>
          <div className="mt-2 pt-2 border-t border-slate-800 text-xs font-mono text-red-300 overflow-x-auto">
            {errorMessage}
          </div>
        </details>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button
            variant="export"
            surface="dark"
            size="lg"
            onClick={() => {
              if (reset) reset();
              else window.location.reload();
            }}
            leftIcon={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
          >
            Reintentar Carga
          </Button>
          <a
            href="/"
            className={getButtonClasses('secondary', 'lg', '', 'dark')}
          >
            <Home className="w-4 h-4" aria-hidden="true" />
            <span>Ir al Inicio</span>
          </a>
        </div>
      </SectionCard>
    </div>
  );
}
