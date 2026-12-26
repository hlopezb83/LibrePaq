import { createRoute, createRouter, lazyRouteComponent } from '@tanstack/react-router';
import { RootErrorFallback } from './components/RootErrorFallback';
import { IndexView } from './views/IndexView';
import { DespachoMonitorRoutePage } from './views/despacho/DespachoMonitorRoutePage';
import { addSearchSchema, adminSearchSchema, ajustesSearchSchema, cuentasSearchSchema, fiscalBancosSearchSchema, polizasSearchSchema, reportesSearchSchema } from './routerSearchSchemas';
import { rootRoute, withOperationalRouteGuard, NotFoundRouteFallback } from './routerShell';
import { z } from 'zod';

// H-22: Carga diferida (Code-Splitting) por ruta con lazyRouteComponent (IndexView síncrono para evitar salto extra en /)
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: IndexView
});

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

const integracionesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/integraciones',
  component: withOperationalRouteGuard(lazyRouteComponent(() => import('./views/IntegracionesView'), 'IntegracionesView'))
});

const mcpSettingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/integraciones/asistentes-mcp',
  component: withOperationalRouteGuard(lazyRouteComponent(() => import('./views/librecarga/McpView'), 'McpSettingsView'))
});

const mcpProposalsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/propuestas-mcp',
  validateSearch: z.object({ mcp: z.guid().optional().catch(undefined) }),
  component: withOperationalRouteGuard(lazyRouteComponent(() => import('./views/librecarga/McpView'), 'McpProposalsView'))
});

const libreCargaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/integraciones/librecarga',
  validateSearch: z.object({
    empresaBanco: z.string().min(1).max(128).optional().catch(undefined),
    mesBanco: z.string().regex(/^(19\d\d|[2-9]\d\d\d)-(0[1-9]|1[0-2])$/).optional().catch(undefined),
    cuentaOrigen: z.guid().optional(),
    acuse: z.guid().optional(),
  }),
  component: withOperationalRouteGuard(lazyRouteComponent(() => import('./views/LibreCargaView'), 'LibreCargaView'))
});

const mcpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/integraciones/librecarga/mcp',
  validateSearch: z.object({ mcp: z.guid().optional().catch(undefined) }),
  component: withOperationalRouteGuard(lazyRouteComponent(() => import('./views/librecarga/McpView'), 'McpView'))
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
  integracionesRoute,
  mcpSettingsRoute,
  mcpProposalsRoute,
  mcpRoute,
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
