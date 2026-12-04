import type * as SentrySdk from '@sentry/react';
import {
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeSentryString,
  sanitizeSentryUrl,
  sanitizeSentryValue
} from './sentry-sanitizer';

let sentryEnabled = false;
let sentrySdk: typeof SentrySdk | null = null;
let sentryLoadPromise: Promise<typeof SentrySdk | null> | null = null;
let pendingRouterInstance: unknown;
let pendingContext: SentryAppContextInput | null = null;

interface SentryEnvConfig {
  dsn: string;
  environment: string;
  tracesSampleRate: number;
  enableInDev: boolean;
  isProd: boolean;
  isTestRuntime: boolean;
}

export function resolveSentryEnvConfig(): SentryEnvConfig {
  const env = typeof import.meta !== 'undefined' && import.meta.env
    ? (import.meta.env as Record<string, unknown>)
    : {};
  const dsn = typeof env.VITE_SENTRY_DSN === 'string' ? env.VITE_SENTRY_DSN.trim() : '';
  const isProd = Boolean(env.PROD);
  const enableInDev = env.VITE_SENTRY_ENABLE_DEV === 'true';
  const environment =
    typeof env.VITE_SENTRY_ENVIRONMENT === 'string' && env.VITE_SENTRY_ENVIRONMENT.trim()
      ? env.VITE_SENTRY_ENVIRONMENT.trim()
      : isProd
        ? 'production'
        : 'development';

  const rawRate =
    typeof env.VITE_SENTRY_TRACES_SAMPLE_RATE === 'string'
      ? Number(env.VITE_SENTRY_TRACES_SAMPLE_RATE)
      : isProd
        ? 0.1
        : 0;
  const tracesSampleRate =
    Number.isFinite(rawRate) && rawRate >= 0 && rawRate <= 1 ? rawRate : isProd ? 0.1 : 0;

  const isTestRuntime =
    typeof process !== 'undefined' &&
    (process.env?.NODE_ENV === 'test' || Boolean(process.env?.BUN_TEST));

  return {
    dsn,
    environment,
    tracesSampleRate,
    enableInDev,
    isProd,
    isTestRuntime
  };
}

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
  if (sentrySdk) return Promise.resolve(sentrySdk);
  if (sentryLoadPromise) return sentryLoadPromise;

  sentryLoadPromise = import('@sentry/react')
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
