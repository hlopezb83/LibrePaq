import { useEffect, type ComponentType } from 'react';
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
import { DespachoMonitorRoutePage } from './views/despacho/DespachoMonitorRoutePage';
import {
  addSearchSchema,
  adminSearchSchema,
  ajustesSearchSchema,
  cuentasSearchSchema,
  fiscalBancosSearchSchema,
  polizasSearchSchema,
  reportesSearchSchema,
  rootSearchSchema
} from './routerSearchSchemas';

const rootRoute = createRootRoute({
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
  validateSearch: addSearchSchema,
  component: withOperationalRouteGuard(
    lazyRouteComponent(
      () => import('./views/AddCfdiView'),
      'AddCfdiView'
    )
  )
});

const polizasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/polizas',
  validateSearch: polizasSearchSchema,
  component: withOperationalRouteGuard(
    lazyRouteComponent(
      () => import('./views/PolizasView'),
      'PolizasView'
    )
  )
});

const libreCargaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/integraciones/librecarga',
  component: withOperationalRouteGuard(lazyRouteComponent(() => import('./views/LibreCargaView'), 'LibreCargaView'))
});

const cuentasRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/cuentas',
  validateSearch: cuentasSearchSchema,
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
  validateSearch: fiscalBancosSearchSchema,
  component: lazyRouteComponent(
    () => import('./views/DiotBancosView'),
    'DiotBancosView'
  )
});

const reportesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reportes',
  validateSearch: reportesSearchSchema,
  component: lazyRouteComponent(
    () => import('./views/ReportesView'),
    'ReportesView'
  )
});

const ajustesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/ajustes',
  validateSearch: ajustesSearchSchema,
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
  validateSearch: adminSearchSchema,
  component: lazyRouteComponent(
    () => import('./views/SuperAdminView'),
    'SuperAdminView'
  )
});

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
  libreCargaRoute,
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
