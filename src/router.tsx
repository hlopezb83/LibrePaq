import { Suspense, useEffect, type ComponentType } from 'react';
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  useNavigate
} from '@tanstack/react-router';
import { CompanyProvider, useCompany } from './context/CompanyContext';
import { ToastProvider } from './context/ToastContext';
import { AuthProvider } from './context/AuthContext';
import { UIModalProvider } from './context/UIModalContext';
import { AppShell } from './components/AppShell';
import { RootErrorFallback } from './components/RootErrorFallback';
import { SentryContextSync } from './components/SentryContextSync';
import { TopLoadingBar } from './components/shell/TopLoadingBar';
import { Button, LoadingState, SectionCard } from './components/ui';
import { IndexView } from './views/IndexView';

const rootRoute = createRootRoute({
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

// H-22: Carga diferida (Code-Splitting) por ruta con lazyRouteComponent (IndexView síncrono para evitar salto extra en /)
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: IndexView
});

function withOperationalRouteGuard<P extends object>(Component: ComponentType<P>) {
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

const addRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/add',
  validateSearch: validateStringSearch,
  component: withOperationalRouteGuard(
    lazyRouteComponent(
      () => import('./views/AddCfdiView'),
      'AddCfdiView'
    )
  )
});

export function validateStringSearch(search: Record<string, unknown>): Record<string, string> {
  const res: Record<string, string> = {};
  for (const [k, v] of Object.entries(search)) {
    if (typeof v === 'string') {
      const trimmed = v.trim();
      const unquoted =
        trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')
          ? trimmed.slice(1, -1)
          : v;
      res[k] = unquoted;
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      res[k] = String(v);
    }
  }
  return res;
}

const polizasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/polizas',
  validateSearch: validateStringSearch,
  component: withOperationalRouteGuard(
    lazyRouteComponent(
      () => import('./views/PolizasView'),
      'PolizasView'
    )
  )
});

const cuentasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/cuentas',
  validateSearch: validateStringSearch,
  component: withOperationalRouteGuard(
    lazyRouteComponent(
      () => import('./views/CatalogoCuentasView'),
      'CatalogoCuentasView'
    )
  )
});

const fiscalBancosRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/fiscal-bancos',
  validateSearch: validateStringSearch,
  component: lazyRouteComponent(
    () => import('./views/DiotBancosView'),
    'DiotBancosView'
  )
});

const reportesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reportes',
  validateSearch: validateStringSearch,
  component: lazyRouteComponent(
    () => import('./views/ReportesView'),
    'ReportesView'
  )
});

const ajustesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ajustes',
  validateSearch: validateStringSearch,
  component: withOperationalRouteGuard(
    lazyRouteComponent(
      () => import('./views/AjustesView'),
      'AjustesView'
    )
  )
});

const landingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/landing',
  component: lazyRouteComponent(
    () => import('./views/LandingPageView'),
    'LandingPageView'
  )
});

const privacyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/privacy',
  component: lazyRouteComponent(
    () => import('./views/PrivacyPolicyView'),
    'PrivacyPolicyView'
  )
});

const termsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/terms',
  component: lazyRouteComponent(
    () => import('./views/TermsOfServiceView'),
    'TermsOfServiceView'
  )
});

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin',
  validateSearch: validateStringSearch,
  component: lazyRouteComponent(
    () => import('./views/SuperAdminView'),
    'SuperAdminView'
  )
});

const LazyDespachoMonitorPanel = lazyRouteComponent(
  () => import('./views/ajustes/DespachoMonitorPanel'),
  'DespachoMonitorPanel'
);

function DespachoMonitorRoutePage() {
  const { companies, activeCompanyId, setActiveCompanyId, canManageFiscalConfig, isLoading, isRoleResolving } = useCompany();
  const navigate = useNavigate();
  useEffect(() => {
    if (isLoading || isRoleResolving) return;
    if (!canManageFiscalConfig) {
      void navigate({ to: '/', replace: true });
    }
  }, [isLoading, isRoleResolving, canManageFiscalConfig, navigate]);
  if (isLoading || isRoleResolving) {
    return (
      <div className="p-4 max-w-md mx-auto">
        <LoadingState title="Verificando permisos…" bodyClassName="py-5 sm:py-6" />
      </div>
    );
  }
  if (!canManageFiscalConfig) {
    return null;
  }
  return (
    <div className="space-y-4">
      <Suspense fallback={null}>
        <LazyDespachoMonitorPanel
          companies={companies}
          activeCompanyId={activeCompanyId}
          onSelectCompany={(companyId) => setActiveCompanyId(companyId)}
          onOpenEfirma={() => void navigate({ to: '/ajustes' })}
        />
      </Suspense>
    </div>
  );
}

const despachoRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/despacho',
  component: withOperationalRouteGuard(DespachoMonitorRoutePage)
});

function NotFoundRouteFallback() {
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

const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  component: lazyRouteComponent(
    () => import('./views/ResetPasswordView'),
    'ResetPasswordView'
  )
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  landingRoute,
  privacyRoute,
  termsRoute,
  addRoute,
  polizasRoute,
  cuentasRoute,
  fiscalBancosRoute,
  reportesRoute,
  ajustesRoute,
  despachoRoute,
  adminRoute,
  resetPasswordRoute
]);

export const router = createRouter({
  routeTree,
  defaultPreload: 'intent',
  defaultErrorComponent: RootErrorFallback,
  defaultNotFoundComponent: NotFoundRouteFallback
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
