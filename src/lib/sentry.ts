import * as Sentry from '@sentry/react';
import {
  sanitizeSentryBreadcrumb,
  sanitizeSentryEvent,
  sanitizeSentryString,
  sanitizeSentryUrl,
  sanitizeSentryValue
} from './sentry-sanitizer';

let sentryEnabled = false;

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

export function initSentry(routerInstance?: unknown): boolean {
  if (sentryEnabled) return true;
  const cfg = resolveSentryEnvConfig();
  if (!cfg.dsn || cfg.isTestRuntime) return false;
  if (!cfg.isProd && !cfg.enableInDev) return false;

  const integrations =
    cfg.tracesSampleRate > 0 && routerInstance
      ? [Sentry.tanstackRouterBrowserTracingIntegration(routerInstance)]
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

  sentryEnabled = true;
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
  try {
    Sentry.setUser(ctx.userId ? { id: String(ctx.userId) } : null);
    Sentry.setTag('is_guest', String(Boolean(ctx.isGuest)));
    if (ctx.effectiveRole) Sentry.setTag('app_role', ctx.effectiveRole);
    if (ctx.platformRole) Sentry.setTag('platform_role', ctx.platformRole);
    if (ctx.pathname) Sentry.setTag('route_path', sanitizeSentryUrl(ctx.pathname));
  } catch {
    // Ignorar fallos silenciosos de contexto
  }
}
