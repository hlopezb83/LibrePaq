// Importación diferida y explícita. Mantiene trazas y errores sin empaquetar integraciones ajenas a LibrePaq.
export {
  browserTracingIntegration, captureException, init, setTag, setUser,
  tanstackRouterBrowserTracingIntegration, withScope
} from '@sentry/react';
