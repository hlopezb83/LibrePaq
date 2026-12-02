# Roadmap de Mejoras Mayores — LibrePaq Pro ERP

Este documento concentra las iniciativas de **mayor alcance** (nuevas funcionalidades, automatizaciones de fondo, integraciones externas, infraestructura CI/CD y escalabilidad multiusuario) y su estado actual frente al repositorio.

> **Convención para agregar nuevas ideas:** añadir una ficha usando la plantilla al final del archivo con su identificador correlativo (`MAY-XX`), el detonador de negocio (*cuándo conviene construirla*) y las áreas del repositorio impactadas.

---

## Resumen de Priorización

### Implementado (Prioridad Alta)
* **`MAY-01` *(Implementada)*:** Blindaje de `sat-soap-sync` (migración `20261210000001_may01_sat_soap_retry_and_packages.sql`, reintentos exponenciales con jitter, seguimiento incremental `completed_package_ids`, división `'AMBOS'`).
* **`MAY-05` *(Implementada)*:** Validación formal contra los 6 `.xsd` oficiales v1.3 de Anexo 24 (`tests/fixtures/xsd/anexo24/`, `tests/anexo24-xsd-validation.test.ts` con `xmllint` y `XMLValidator.validate` + `XSD_SCHEMA_SPECS` en `src/shared/sat-anexo24-zip.ts`).
* **`MAY-04` *(Implementada)*:** Job `deno-edge-check` (`typecheck:edge`) y `test:e2e` en `.github/workflows/ci.yml`, más smoke E2E real en navegador (`scripts/e2e-smoke.ts` con `puppeteer-core`).
* **`MAY-06` *(Implementada)*:** Telemetría compartida en Edge Functions (`supabase/functions/_shared/edge-telemetry.ts` en las 7 Edge Functions, `tests/edge-telemetry.test.ts`) y alerta `Notify on Worker Failure` en `.github/workflows/sat-sync-cron.yml` + `::error::` en `scripts/sat-cron-worker.ts`.

### Pospuesto (Evaluar con mayor escala)
* **`MAY-06`:** Respaldos cifrados programados en Supabase Storage con verificación automática de restauración.
* **`MAY-05`:** Recordatorios programados de vencimientos fiscales (Día 17, DIOT, Cierre Anual).
* **`MAY-04`:** Canales *preview* automáticos por PR en Firebase Hosting.

### Descartado (Bajo ROI)
* **`MAY-02`:** Conectores bancarios directos (Open Finance) — cubierto suficientemente por extracción PDF con Gemini (`extract-bank-statement`) + conciliación N:M.
* **`MAY-01`:** Paridad total de orquestación SOAP desatendida en modo SQLite local.

---

## Backlog Priorizado de Mejoras Mayores

### [MAY-01] Orquestación SAT Desatendida de Punta a Punta (SOAP + Lista 69-B + Estatus CFDI)
* **Estado:** Completada (alcance acotado)
* **Categoría:** Automatización Fiscal / Backend Cloud
* **Detonador de negocio:** Despachos con múltiples RFCs activos que requieran descargas masivas nocturnas y monitoreo automático sin intervención manual del contador.
* **Qué se construyó:**
  * Orquestación programada en [`.github/workflows/sat-sync-cron.yml`](../.github/workflows/sat-sync-cron.yml) y [`scripts/sat-cron-worker.ts`](../scripts/sat-cron-worker.ts) con `parseCfdiXmlString` ([`src/shared/cfdi-xml.ts`](../src/shared/cfdi-xml.ts)) y RPC `claim_sat_download_requests_atomic`.
  * Migración [`supabase/migrations/20261210000001_may01_sat_soap_retry_and_packages.sql`](../supabase/migrations/20261210000001_may01_sat_soap_retry_and_packages.sql) agregando `retry_count`, `next_retry_at`, `last_error` y `completed_package_ids` a `sat_download_requests`.
  * Backoff exponencial (`MAX_SAT_RETRIES`, `computeSatRetryState`) y reintentos HTTP SOAP con jitter (`fetchSatWithRetry`) en [`supabase/functions/sat-soap-sync/crypto-helpers.ts`](../supabase/functions/sat-soap-sync/crypto-helpers.ts), [`supabase/functions/sat-soap-sync/handlers.ts`](../supabase/functions/sat-soap-sync/handlers.ts) y [`scripts/sat-cron-worker.ts`](../scripts/sat-cron-worker.ts), evitando reprocesar paquetes ya descargados.
  * Soporte `'AMBOS'` (`EMITIDOS` + `RECIBIDOS`) en `executeSatSoapDownload` ([`src/lib/supabase/supabase-soap-download.ts`](../src/lib/supabase/supabase-soap-download.ts)) y pruebas en [`tests/sat-cron-worker.test.ts`](../tests/sat-cron-worker.test.ts).
  * Tabla `sat_efos_69b` en PostgreSQL y SQLite, más la Edge Function [`supabase/functions/sat-status-verify/`](../supabase/functions/sat-status-verify/) como proxy servidor para `ConsultaCFDIService.svc` y cruce 69-B.
* **Descartado:**
  * Paridad total de orquestación SOAP desatendida en modo SQLite local.
* **Áreas relacionadas:** `supabase/functions/sat-soap-sync/`, `supabase/functions/sat-status-verify/`, `supabase/migrations/20261210000001_may01_sat_soap_retry_and_packages.sql`, `scripts/sat-cron-worker.ts`, `src/server/repositories/sat-soap-download.service.ts`, `src/shared/sat-69b.ts`, `src/shared/sat-cfdi-status.ts`, `src/shared/sat-certificate-parser.ts`, `src/lib/supabase/supabase-soap-download.ts`.

---

### [MAY-02] Motor Configurable de Reglas Contables y Conciliación Bancaria Avanzada
* **Estado:** Completada (alcance acotado)
* **Categoría:** Automatización Contable / Producto Core
* **Detonador de negocio:** Clientes recurrentes con alto volumen de facturas o múltiples cuentas bancarias donde el mapeo fijo por defecto ya no basta.
* **Qué se construyó:**
  * Reglas contables persistidas en `accounting_rules` con cliente [`src/lib/accounting-rules-client.ts`](../src/lib/accounting-rules-client.ts), rutas [`src/server/routes/accounting-rules.routes.ts`](../src/server/routes/accounting-rules.routes.ts) y motor [`src/shared/engine/auto-poliza-rules.ts`](../src/shared/engine/auto-poliza-rules.ts).
  * Conciliación bancaria N:1 y N:M (`bank_statement_matches`, [`src/shared/engine/bank-n1-matcher.ts`](../src/shared/engine/bank-n1-matcher.ts), `bank-n1.routes.ts`, RPC `apply_bank_nm_matches_atomic`), soporte PPD/REP y fluctuación cambiaria NIF B-15.
  * Extracción de movimientos bancarios desde PDF mediante la Edge Function `extract-bank-statement` (Gemini 2.5 Flash).
* **Descartado:**
  * Conectores bancarios directos (Open Finance), cubierto suficientemente por extracción PDF con Gemini (`extract-bank-statement`) + conciliación N:M.
* **Áreas relacionadas:** `src/shared/engine/auto-poliza-rules.ts`, `src/shared/engine/bank-n1-matcher.ts`, `src/shared/engine/fiscal.engine.ts`, `src/lib/accounting-rules-client.ts`, `supabase/functions/extract-bank-statement/`, `src/views/fiscal-bancos/`.

---

### [MAY-03] Multiusuario Real para Despachos Contables (RBAC, Revisiones y Bitácora)
* **Estado:** Completada
* **Categoría:** Seguridad / Colaboración B2B
* **Detonador de negocio:** Despachos con varios auxiliares, contadores senior y clientes que necesitan acceso concurrente y diferenciado a las mismas empresas.
* **Qué se construyó:**
  * Modelo RBAC multiusuario en [`supabase/migrations/20261124000002_ola2_despacho_rbac_audit.sql`](../supabase/migrations/20261124000002_ola2_despacho_rbac_audit.sql) (`workspace_members`, `company_member_access`, `company_audit_logs`) con roles `SOCIO`, `CONTADOR`, `AUXILIAR` y `CLIENTE_LECTURA` reforzados por políticas RLS.
  * Flujo de invitaciones y bitácora mediante la Edge Function `workspace-invites` y [`src/lib/workspace-rbac-client.ts`](../src/lib/workspace-rbac-client.ts).
  * Comunicados globales persistentes de SuperAdmin (`platform_broadcasts` en `supabase/migrations/20261123000001_superadmin_platform_ops.sql`) integrados en [`src/views/admin/SuperAdminBroadcastTab.tsx`](../src/views/admin/SuperAdminBroadcastTab.tsx).
* **Áreas relacionadas:** `supabase/migrations/`, `supabase/functions/workspace-invites/`, `src/lib/workspace-rbac-client.ts`, `src/context/AuthContext.tsx`, `src/context/CompanyContext.tsx`, `src/views/SuperAdminView.tsx`, `src/views/admin/SuperAdminBroadcastTab.tsx`.

---

### [MAY-04] Suite E2E en Navegador y Despliegue Automatizado a Firebase Hosting + Previews
* **Estado:** Completada (alcance acotado)
* **Categoría:** QA / DevOps / CI-CD
* **Detonador de negocio:** Frecuencia semanal/diaria de releases donde el riesgo de regresiones visuales, de ruteo SPA o de RLS supera el tiempo de prueba manual.
* **Qué se construyó:**
  * Pipeline CI en [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) con typecheck, audit, `bun test`, build, job `deno-edge-check` (`typecheck:edge` en [`package.json`](../package.json) para `supabase/functions/`), instalación de `libxml2-utils` y ejecución de `test:e2e`.
  * Smoke E2E real en navegador con `puppeteer-core` en [`scripts/e2e-smoke.ts`](../scripts/e2e-smoke.ts) (`Auth/Demo → Carga CFDI → Póliza → Reporte/Anexo 24`), complementando las pruebas de flujo en `tests/ola4-e2e-monthly-cycle.test.ts` y `tests/r28-ola1-fiscal-e2e.test.ts`.
  * Workflow de despliegue en [`.github/workflows/deploy-hosting.yml`](../.github/workflows/deploy-hosting.yml) hacia Firebase Hosting ([`firebase.json`](../firebase.json)) vía `workflow_dispatch`.
* **Pospuesto:**
  * Canales *preview* automáticos por PR en Firebase Hosting.
* **Áreas relacionadas:** `.github/workflows/ci.yml`, `.github/workflows/deploy-hosting.yml`, `scripts/e2e-smoke.ts`, `supabase/functions/`, `server.ts`, `firebase.json`, `package.json`, `tests/`.

---

### [MAY-05] Validación XSD Oficial de Anexo 24 y Cumplimiento Fiscal Extendido (Nómina 1.2 / Activos / Alertas)
* **Estado:** Completada (alcance acotado)
* **Categoría:** Cumplimiento SAT / Reporteo Contable
* **Detonador de negocio:** Auditorías formales ante el SAT o empresas con plantilla laboral e inventarios importantes de activo fijo.
* **Qué se construyó:**
  * Esquemas `.xsd` oficiales v1.3 de Anexo 24 y `catalog.xml` vendoreados en `tests/fixtures/xsd/anexo24/`, validados formalmente con `xmllint` en [`tests/anexo24-xsd-validation.test.ts`](../tests/anexo24-xsd-validation.test.ts).
  * Validación estructural pre-exportación (`XMLValidator.validate`, `XSD_SCHEMA_SPECS`, `resolveXsdSpecKey`) en [`src/shared/sat-anexo24-zip.ts`](../src/shared/sat-anexo24-zip.ts).
  * Soporte de CFDI Nómina 1.2 y amarre patronal (`auto-poliza-nomina.ts`, `payroll-summary.engine.ts`, `payroll_period_settings`) y generación de póliza mensual de depreciación desde `fixed_assets` (`generateMonthlyDepreciationPoliza`, `fixed_asset_depreciation_entries`).
* **Pospuesto:**
  * Recordatorios programados de vencimientos fiscales (Día 17, DIOT, Cierre Anual).
* **Áreas relacionadas:** `src/shared/sat-anexo24.ts`, `src/shared/sat-anexo24-zip.ts`, `tests/fixtures/xsd/anexo24/`, `tests/anexo24-xsd-validation.test.ts`, `src/shared/engine/fixed-assets.engine.ts`, `src/shared/engine/payroll-summary.engine.ts`, `src/shared/engine/tax-provision.engine.ts`.

---

### [MAY-06] Observabilidad Operativa, Telemetría y Respaldos Programados en la Nube
* **Estado:** Completada (alcance acotado)
* **Categoría:** Confiabilidad / SRE
* **Detonador de negocio:** Tráfico continuo de usuarios de pago donde detectar fallos silenciosos en clientes o Edge Functions antes de recibir tickets de soporte es crítico.
* **Qué se construyó:**
  * Telemetría frontend con Sentry (`@sentry/react`, `@sentry/vite-plugin`, [`src/lib/sentry.ts`](../src/lib/sentry.ts), `sentry-sanitizer.ts`) sin exponer secretos FIEL.
  * Telemetría compartida en Edge Functions ([`supabase/functions/_shared/edge-telemetry.ts`](../supabase/functions/_shared/edge-telemetry.ts)) instrumentada en las 7 Edge Functions y cubierta por [`tests/edge-telemetry.test.ts`](../tests/edge-telemetry.test.ts).
  * Alerta `Notify on Worker Failure` en [`.github/workflows/sat-sync-cron.yml`](../.github/workflows/sat-sync-cron.yml) junto con anotación `::error::` en [`scripts/sat-cron-worker.ts`](../scripts/sat-cron-worker.ts).
  * Monitoreo de salud vía Edge Function `admin-health-monitor` (`platform_alerts`) y exportación/restauración JSON por empresa (`backup-restore.repo.ts`, [`src/lib/supabase/supabase-backup-restore.ts`](../src/lib/supabase/supabase-backup-restore.ts)).
* **Pospuesto:**
  * Respaldos cifrados programados en Supabase Storage con verificación automática de restauración.
* **Áreas relacionadas:** `src/lib/sentry.ts`, `src/components/RootErrorFallback.tsx`, `supabase/functions/_shared/edge-telemetry.ts`, `supabase/functions/admin-health-monitor/`, `.github/workflows/sat-sync-cron.yml`, `scripts/sat-cron-worker.ts`, `src/lib/supabase/supabase-backup-restore.ts`.

---

### [MAY-07] Unificación Dual-Backend, RPCs Transaccionales en Postgres y Bóveda Cifrada FIEL
* **Estado:** Completada
* **Categoría:** Arquitectura / Seguridad / Base de Datos
* **Detonador de negocio:** Crecimiento de empresas activas en producción cloud donde las escrituras multi-tabla desde cliente (`polizas`, `cfdi_documents`, respaldos JSON), el límite de filas de PostgREST o el despliegue de `server.ts` como API pública exijan atomicidad y autorización estricta.
* **Qué se construyó:**
  * Middleware JWT de Supabase y validación multi-tenant en Hono (`src/server/api.ts`, `src/server/auth-actor.ts`).
  * RPCs transaccionales `SECURITY DEFINER` en PostgreSQL (`upsert_poliza_atomic`, `delete_poliza_atomic`, `restore_company_backup_atomic`, `delete_company_cascade`, `apply_bank_nm_matches_atomic`, `unmatch_bank_group_atomic`, `replace_company_catalog_atomic`, etc.).
  * Endurecimiento RLS y cifrado de llave privada FIEL (`supabase/migrations/20261103000001_secure_fiel_credentials_rls.sql`, `decryptPrivateKeyIfNeeded`).
* **Áreas relacionadas:** `src/server/routes/`, `src/server/auth-actor.ts`, `src/lib/supabase/`, `supabase/migrations/`, `supabase/functions/sat-soap-sync/`.

---

### [MAY-08] Cumplimiento Fiscal SAT Multi-tasa, DIOT A-29 y Ciclo Multi-Ejercicio / Periodo 13
* **Estado:** Completada
* **Categoría:** Cumplimiento Fiscal / Contabilidad Core
* **Detonador de negocio:** Despachos y empresas con operaciones en Zona Fronteriza (`8%`), tasas mixtas (`16%`/`0%`/exento), IEPS, múltiples ejercicios históricos o procesos formales de cierre anual contable y fiscal.
* **Qué se construyó:**
  * Soporte fiscal multi-tasa y EFOS (`supabase/migrations/20261124000001_ola1_fiscal_multitasa_efos.sql`) con motores [`src/shared/engine/diot.engine.ts`](../src/shared/engine/diot.engine.ts), [`src/shared/engine/fiscal.engine.ts`](../src/shared/engine/fiscal.engine.ts) y [`src/shared/engine/sat-dyp-formatter.ts`](../src/shared/engine/sat-dyp-formatter.ts).
  * Historial de `tax_parameters` y depreciación acumulada por ejercicio/periodo.
  * Soporte integral de cierre anual y Periodo 13 (`polizas-closing.repo.ts`, [`src/lib/supabase/supabase-closing-verification.ts`](../src/lib/supabase/supabase-closing-verification.ts)).
* **Áreas relacionadas:** `src/shared/engine/diot.engine.ts`, `src/shared/engine/fiscal.engine.ts`, `src/shared/engine/sat-dyp-formatter.ts`, `src/lib/supabase/supabase-closing-verification.ts`, `src/lib/supabase/supabase-reports-dashboard.ts`, `src/views/reportes/`.

---

### [MAY-09] Motor Fiel de Representación Impresa XML (CFDI 4.0) y Exportación Agrupada `.zip`
* **Estado:** Completada
* **Categoría:** Producto / Experiencia del Contador
* **Detonador de negocio:** Contadores que auditan CFDIs a detalle contra el `xmlRaw` real del SAT o que descargan paquetes completos de cierre mensual sin bloqueos por descargas múltiples del navegador.
* **Qué se construyó:**
  * Previsualización impresa y pestaña XML ([`src/views/cfdi/preview/CfdiFacturaTab.tsx`](../src/views/cfdi/preview/CfdiFacturaTab.tsx), [`src/views/cfdi/preview/CfdiXmlTab.tsx`](../src/views/cfdi/preview/CfdiXmlTab.tsx), `cfdi-preview-parser.ts`, `cfdiXmlHelpers.ts`) parseando el `xmlRaw` real del CFDI.
  * Empaquetado de entregables múltiples en `.zip` con `fflate` (`zipSync` en [`src/components/deliverables/deliverableCsvExport.ts`](../src/components/deliverables/deliverableCsvExport.ts)) y exportación `.xlsx` multi-hoja ([`src/lib/excel-export.ts`](../src/lib/excel-export.ts)).
* **Áreas relacionadas:** `src/views/cfdi/preview/`, `src/components/deliverables/deliverableCsvExport.ts`, `src/lib/excel-export.ts`, `src/shared/cfdi-xml.ts`.

---

## Plantilla para Nuevas Mejoras Mayores

```markdown
### [MAY-XX] Título de la Iniciativa
* **Estado:** Propuesta / En evaluación / En progreso / Parcialmente implementada / Completada
* **Categoría:** Producto / Automatización / Seguridad / Infraestructura / Fiscal
* **Detonador de negocio:** Qué necesidad real o volumen justifica construirla
* **Qué requiere construir:**
  * Punto técnico 1
  * Punto técnico 2
* **Áreas relacionadas:** `ruta/al/archivo`, `otra/carpeta/`
```
