import type * as SentrySdk from './sentry-client';
import { sanitizeSentryBreadcrumb, sanitizeSentryEvent, sanitizeSentryString, sanitizeSentryUrl, sanitizeSentryValue } from './sentry-sanitizer';
import { type SentryEnvConfig, resolveSentryEnvConfig } from './sentry-env';
let sentryEnabled = false;

let sentrySdk: typeof SentrySdk | null = null;

let sentryLoadPromise: Promise<typeof SentrySdk | null> | null = null;

let pendingRouterInstance: unknown;

let pendingContext: SentryAppContextInput | null = null;

export function isSentryActive(): boolean {
  return sentryEnabled;
}

function applyContextWithSdk(Sentry: typeof SentrySdk, ctx: SentryAppContextInput): void {
  Sentry.setUser(ctx.userId ? { id: String(ctx.userId) } : null);
  Sentry.setTag('is_guest', String(Boolean(ctx.isGuest)));
  if (ctx.effectiveRole) Sentry.setTag('app_role', ctx.effectiveRole);
  if (ctx.platformRole) Sentry.setTag('platform_role', ctx.platformRole);
  if (ctx.pathname) Sentry.setTag('route_path', sanitizeSentryUrl(ctx.pathname));
}

function loadAndInitSentry(cfg: SentryEnvConfig): Promise<typeof SentrySdk | null> {
  // Permitir que Vite omita el SDK en compilaciones que ya operan sin telemetría.
  if (import.meta.env.PROD && !import.meta.env.VITE_SENTRY_DSN) return Promise.resolve(null);
  if (sentrySdk) return Promise.resolve(sentrySdk);
  if (sentryLoadPromise) return sentryLoadPromise;

  sentryLoadPromise = import('./sentry-client')
    .then((Sentry) => {
      const integrations =
        cfg.tracesSampleRate > 0 && pendingRouterInstance
          ? [Sentry.tanstackRouterBrowserTracingIntegration(pendingRouterInstance)]
          : cfg.tracesSampleRate > 0
            ? [Sentry.browserTracingIntegration()]
            : [];

      Sentry.init({
        dsn: cfg.dsn,
        environment: cfg.environment,
        dataCollection: {
          userInfo: false,
          cookies: false,
          httpHeaders: false,
          httpBodies: [],
          urlQueryParams: false
        },
        integrations,
        tracesSampleRate: cfg.tracesSampleRate,
        tracePropagationTargets: [/^\/api\//],
        replaysSessionSampleRate: 0,
        replaysOnErrorSampleRate: 0,
        ignoreErrors: [
          'ResizeObserver loop limit exceeded',
          'ResizeObserver loop completed with undelivered notifications.',
          'AbortError',
          'Non-Error promise rejection captured',
          'Failed to fetch',
          'Load failed',
          'NetworkError when attempting to fetch resource.'
        ],
        beforeSend: (event) => sanitizeSentryEvent(event),
        beforeBreadcrumb: (breadcrumb) => sanitizeSentryBreadcrumb(breadcrumb)
      });

      sentrySdk = Sentry;
      if (pendingContext) {
        applyContextWithSdk(Sentry, pendingContext);
      }
      return Sentry;
    })
    .catch(() => null);

  return sentryLoadPromise;
}

export function initSentry(routerInstance?: unknown): boolean {
  if (sentryEnabled) return true;
  const cfg = resolveSentryEnvConfig();
  if (!cfg.dsn || cfg.isTestRuntime) return false;
  if (!cfg.isProd && !cfg.enableInDev) return false;

  pendingRouterInstance = routerInstance;
  sentryEnabled = true;

  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(() => void loadAndInitSentry(cfg), { timeout: 2500 });
  } else if (typeof globalThis.setTimeout === 'function') {
    globalThis.setTimeout(() => void loadAndInitSentry(cfg), 1200);
  } else {
    void loadAndInitSentry(cfg);
  }
  return true;
}

export interface CaptureAppExceptionContext {
  boundary?: string;
  componentStack?: string | null;
  extra?: Record<string, unknown>;
}

export function captureAppException(
  error: unknown,
  context?: CaptureAppExceptionContext
): void {
  if (!sentryEnabled) return;
  const sendWithSdk = (Sentry: typeof SentrySdk) => {
    try {
      const cleanStack =
        typeof context?.componentStack === 'string' && context.componentStack.trim()
          ? sanitizeSentryString(context.componentStack.slice(0, 2000))
          : undefined;
      const cleanExtra = context?.extra
        ? (sanitizeSentryValue(context.extra, 0) as Record<string, unknown>)
        : undefined;

      Sentry.withScope((scope) => {
        if (context?.boundary) scope.setTag('error_boundary', context.boundary);
        if (cleanStack) scope.setExtra('componentStack', cleanStack);
        if (cleanExtra) scope.setExtras(cleanExtra);
        Sentry.captureException(error);
      });
    } catch {
      // Nunca romper el flujo contable por telemetría
    }
  };

  if (sentrySdk) {
    sendWithSdk(sentrySdk);
    return;
  }

  const cfg = resolveSentryEnvConfig();
  void loadAndInitSentry(cfg).then((Sentry) => {
    if (Sentry) sendWithSdk(Sentry);
  });
}

export interface SentryAppContextInput {
  userId?: string | null;
  isGuest?: boolean;
  effectiveRole?: string | null;
  platformRole?: string | null;
  pathname?: string;
}

export function setSentryAppContext(ctx: SentryAppContextInput): void {
  if (!sentryEnabled) return;
  pendingContext = ctx;
  if (!sentrySdk) return;
  try {
    applyContextWithSdk(sentrySdk, ctx);
  } catch {
    // Ignorar fallos silenciosos de contexto
  }
}
