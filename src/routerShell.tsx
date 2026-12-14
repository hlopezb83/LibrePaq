import { useEffect, type ComponentType } from 'react';
import { createRootRoute, Outlet, useNavigate } from '@tanstack/react-router';
import { CompanyProvider, useCompany } from './context/CompanyContext';
import { ToastProvider } from './context/ToastContext';
import { AuthProvider } from './context/AuthContext';
import { UIModalProvider } from './context/UIModalContext';
import { AppShell } from './components/AppShell';
import { RootErrorFallback } from './components/RootErrorFallback';
import { SentryContextSync } from './components/SentryContextSync';
import { TopLoadingBar } from './components/shell/TopLoadingBar';
import { Button, LoadingState, SectionCard } from './components/ui';
import { rootSearchSchema } from './routerSearchSchemas';

export const rootRoute = createRootRoute({
  validateSearch: rootSearchSchema,
  component: () => (
    <AuthProvider>
      <CompanyProvider>
        <ToastProvider>
          <UIModalProvider>
            <SentryContextSync />
            <TopLoadingBar />
            <AppShell>
              <Outlet />
            </AppShell>
          </UIModalProvider>
        </ToastProvider>
      </CompanyProvider>
    </AuthProvider>
  ),
  errorComponent: RootErrorFallback
});

export function withOperationalRouteGuard<P extends object>(Component: ComponentType<P>) {
  return function GuardedOperationalRoute(props: P) {
    const { isReadOnlyClient, isLoading, isRoleResolving } = useCompany();
    const navigate = useNavigate();
    useEffect(() => {
      if (isLoading || isRoleResolving) return;
      if (isReadOnlyClient) {
        void navigate({ to: '/reportes', replace: true });
      }
    }, [isLoading, isRoleResolving, isReadOnlyClient, navigate]);
    if (isLoading || isRoleResolving) {
      return (
        <div className="p-4 max-w-md mx-auto">
          <LoadingState title="Verificando permisos…" bodyClassName="py-5 sm:py-6" />
        </div>
      );
    }
    if (isReadOnlyClient) {
      return null;
    }
    return <Component {...props} />;
  };
}

export function NotFoundRouteFallback() {
  const navigate = useNavigate();
  return (
    <div className="m-4 my-8 max-w-lg mx-auto">
      <SectionCard as="div" className="text-center p-6" bodyClassName="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">Página no encontrada (404)</h1>
        <p className="text-sm text-slate-600">
          La ruta solicitada no existe o no está disponible en este módulo contable.
        </p>
        <div className="flex justify-center">
          <Button variant="primary" onClick={() => void navigate({ to: '/' })}>
            Volver al Tablero Fiscal
          </Button>
        </div>
      </SectionCard>
    </div>
  );
}
