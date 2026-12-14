export interface SentryEnvConfig {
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
