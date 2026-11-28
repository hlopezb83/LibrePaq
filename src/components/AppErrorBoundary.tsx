import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';
import { captureAppException } from '../lib/sentry';
import { Button, SectionCard, getButtonClasses } from './ui';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class AppErrorBoundary extends Component<Props, State> {
  public override state: State = {
    hasError: false,
    error: null
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[LibrePaq Pro Module Error]', error, errorInfo);
    captureAppException(error, {
      boundary: 'AppErrorBoundary',
      componentStack: errorInfo.componentStack
    });
  }

  public reset = () => {
    this.setState({ hasError: false, error: null });
  };

  public override render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;
      const msg = this.state.error?.message || 'Error inesperado en el módulo contable';

      return (
        <div role="alert" className="my-4 max-w-xl mx-auto">
          <SectionCard
            as="div"
            className="dark-surface bg-[#0a1120]! border-red-500/30! text-center"
            bodyClassName="flex flex-col items-center"
          >
            <div className="w-12 h-12 rounded-2xl bg-red-950/70 text-red-300 border border-red-800/70 flex items-center justify-center mx-auto mb-3">
              <AlertTriangle className="w-6 h-6" aria-hidden="true" />
            </div>
            <h3 className="text-base font-bold text-slate-100 mb-1">
              Interrupción en el Módulo Contable
            </h3>
            <p className="text-xs text-slate-300 mb-3 leading-relaxed">
              Ocurrió un error inesperado al procesar la vista. Tu empresa activa, menú de navegación y sesión permanecen intactos.
            </p>
            <details className="max-w-md w-full mx-auto mb-4 text-left bg-slate-950/90 rounded-xl border border-slate-800 p-2.5">
              <summary className="text-xs font-semibold text-slate-200 cursor-pointer select-none">
                Ver detalle técnico del error
              </summary>
              <div className="mt-2 pt-2 border-t border-slate-800 text-xs font-mono text-red-300 overflow-x-auto">
                {msg}
              </div>
            </details>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                variant="export"
                surface="dark"
                size="md"
                onClick={this.reset}
                leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                Reintentar Vista
              </Button>
              <a
                href="/"
                className={getButtonClasses('secondary', 'md', '', 'dark')}
              >
                <Home className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Ir al Tablero</span>
              </a>
            </div>
          </SectionCard>
        </div>
      );
    }

    return this.props.children;
  }
}
