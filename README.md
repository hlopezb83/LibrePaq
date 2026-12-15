# LibrePaq Pro ERP

Sistema Contable y Fiscal Inteligente en la Nube con Facturación Electrónica SAT Anexo 24, orientado a despachos contables y contribuyentes en México.

## Stack Tecnológico

- **Runtime y Build:** Bun, Vite 8.4, `@vitejs/plugin-react`, `@tailwindcss/vite` (Tailwind CSS v4).
- **Frontend:** React 19.3, TypeScript 7, TanStack Router, TanStack Query, TanStack Table, TanStack Virtual, Floating UI, Lucide Icons, Sonner, Zod, Sentry.
- **Utilidades Fiscales y Exportación:** `fast-xml-parser`, `fflate`, `write-excel-file`, `qrcode`.
- **Backend y Persistencia:**
  - **Modo Local:** API REST modular con Hono 4.13 y SQLite (`bun:sqlite`) ejecutada desde `server.ts`.
  - **Modo Cloud:** Supabase (PostgreSQL, Row Level Security, RPCs atómicos y Deno Edge Functions).
  - **Modo Sandbox / Demo:** Estado en memoria del navegador con motores contables ejecutados en el cliente.

## Configuración de Entorno

Copia `.env.example` a `.env` y configura las credenciales requeridas según el modo de despliegue:

- **Supabase Cloud:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- **Firebase Hosting / Analytics:** `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MEASUREMENT_ID`.
- **Soporte:** `VITE_WHATSAPP_SUPPORT_PHONE`.
- **Observabilidad (Sentry):** `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT`, `VITE_SENTRY_TRACES_SAMPLE_RATE` (y opcionalmente `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` para builds con source maps).

## Comandos Principales

```bash
# Servidor de desarrollo (Vite + proxy /api/* hacia Hono)
bun run dev

# Verificación de tipos TypeScript
bun run typecheck

# Suite de pruebas (incluyendo invariantes del codebase)
bun test

# Build de producción
bun run build

# Previsualización de build
bun run preview

# Servidor de producción local (Hono + SQLite + estáticos ./dist)
bun run start

# Publicar el directorio dist verificado desde la CLI local
bun run deploy:hosting

# O compilar y publicar desde la CLI local en un solo paso
bun run build:deploy
```

GitHub Actions ejecuta la CI. La publicación en Firebase Hosting se hace desde la CLI local con la configuración de producción del commit verificado. Evita publicar el directorio `dist` generado por las pruebas con Supabase simulado.

## Documentación

- [Arquitectura y Componentes del ERP](docs/ERP_ARQUITECTURA_Y_COMPONENTES.md): Visión general, despacho dinámico de API, contextos, rutas, módulos funcionales, capa de servidor y Supabase.
- [Roadmap de Mejoras Mayores](docs/roadmap-mejoras-mayores.md): Estado de iniciativas mayores, entregables completados y pendientes técnicos.
