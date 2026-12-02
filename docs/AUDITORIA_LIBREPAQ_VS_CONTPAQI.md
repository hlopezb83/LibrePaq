# Auditoría Integral y Dictamen Comparativo: LibrePaq Pro ERP vs. CONTPAQi Contabilidad

> **Alcance y Metodología:** Auditoría estática de código realizada sobre `c:\Repos\LibrePaq` (verificando motores en `src/shared/engine/`, vistas en `src/views/`, componentes en `src/components/`, clientes en `src/lib/`, servidor en `src/server/` y esquema/Edge Functions en `supabase/`), actualizada tras la ejecución, verificación y despliegue en `main` de los **Sprints 1, 2 y 3** (`bun run typecheck`: 0 errores; `bun test`: 1212 pass / 0 fail; `bun run build`: 3603 módulos; `bun run test:e2e`: pass). Los flujos de interfaz y cloud no ejecutados en navegador se marcan como **`No verificado en vivo (análisis de código)`**.

---

## 1. Resumen Ejecutivo y Veredicto Global

LibrePaq Pro ERP presenta una base arquitectónica y fiscal sólida: aritmética contable en centavos enteros (`toCents` / `fromCents` / `sumCents`), aislamiento multi-tenant con RLS y RPCs atómicos en PostgreSQL, validación de candados de periodo en SQLite y Postgres, cobertura fiscal SAT amplia (CFDI 4.0, SOAP v1.5, EFOS 69-B, DIOT A-29 multi-tasa, Anexo 24 v1.3 validado contra XSD oficiales, Día 17, Declaración Anual y amarre 3 vías) y captura rápida por teclado en pólizas.

### Estado Tras Sprints 1–3
* **Cero hallazgos `P0` (bloqueantes de corrupción contable o fuga multi-tenant).**
* **Todos los hallazgos `P1` de los Sprints 1 y 2 y los entregables mayores del Sprint 3 han sido resueltos (Sprints 1–3)**:
  * **Sprint 1**: Guardas `isGuestDemoMode()` en `supabase-custom-inpc.ts`, `supabase-ronda11.ts` y `supabase-cxc-sat.ts`; corrección de auto-commit `Tab` en `AccountPickerCombobox`; foco automático y `Ctrl+S` en `PolizaEditorModal`; protección `beforeunload` (`useUnsavedChangesGuard`); traducciones de errores en `friendly-error.ts`; auditoría bancaria consolidada sobre todas las cuentas `102*`; y `ZIP Mensual (CT + BN)` unificado.
  * **Sprint 2**: Selector de segmento y vista previa en lote CFDI (`CfdiBatchActionBar` / `CfdiBatchPreviewModal`), mapeador interactivo de CSV bancario (`BankCsvMapperModal`), sincronización Día 17 ↔ Declaración Anual, descarga unificada `.xlsx`/`.zip` en Dossier, y triggers `enforce_period_lock` directos sobre tablas bancarias en Postgres.
  * **Sprint 3**: Flujo de aprobación de pólizas (`BORRADOR → REVISADA → APROBADA` con RPC atómico, roles y badges UI), Asistente de Migración CONTPAQi en 3 pasos (`ContpaqMigrationWizardModal` con `PL.xml` y UUIDs `AD`), y pulido `P2` de UI/UX (`PolizaEditorModal` `6xl`, `DashboardTrendSection` con `TableShell`, `BalanzaTab` CTA y navegación por teclado en `CfdiTable`).
* **Madurez Global por Perfil (post-Sprints 1–3)**:
  * **PyME / Persona Física:** **`LISTO PARA SUSTITUIR`** a CONTPAQi Contabilidad.
  * **Despacho Pequeño-Mediano (5–50 RFCs):** **`LISTO PARA SUSTITUIR`** *(con mejoras opcionales de retención como respaldos programados en Storage y recordatorios de vencimientos)*.
  * **Despacho Grande / Corporativo (50+ RFCs):** **`BRECHAS RESTANTES`** *(Hoja Electrónica / conector Excel en vivo y constructor de reportes a la medida)*.

---

## 2. Bugs Técnicos, Integridad Contable y Seguridad

*(Estado: `No verificado en vivo (análisis de código)` en los flujos Cloud/UI no cubiertos por `bun test`.)*

### Fortalezas Verificadas
* **Partida doble y cierre anual P13**: `src/shared/engine/invariants-and-math.ts` (L32–100) centraliza aritmética en centavos enteros y `validateDoubleEntryMovements`; `src/shared/engine/bank-and-closing.engine.ts` (`buildYearCloseMovements`, L118–185) y `src/server/repositories/polizas-closing.repo.ts` (L18–65) preservan pólizas manuales en Periodo 13 (`origin = 'CIERRE_ANUAL'` únicamente) y validan `assertPeriodOpen(..., 13)`.
* **Candados de periodo**: Todos los repositorios de escritura en `src/server/repositories/` invocan `assertPeriodOpen(...)`, y en PostgreSQL `enforce_period_lock()` (`supabase/migrations/20261208000001_ronda30_rpc_rbac_and_locks.sql:519`) protege vía triggers `polizas`, `poliza_movements`, `poliza_cfdis`, `cfdi_documents`, `inventory_periods`, `tax_parameters`, `payroll_period_settings`, `annual_tax_snapshots` y `fixed_asset_depreciation_entries`.
* **Multi-empresa, caché y RBAC**: `src/context/AuthContext.tsx` (L96, L140, L216, L289–295) limpia `sessionStorage` y ejecuta `queryClient.cancelQueries()` + `queryClient.clear()` al cambiar de usuario/logout; `src/context/CompanyContext.tsx` (L251, L272–275, L302–306) invalida queries por empresa, aplica `setClientReadOnlyMode(isReadOnlyClient)` y evita que `AUXILIAR` persista el periodo global en BD; `src/server/routes/*.ts` aplica `assertRouteCompanyAccess`.

### Hallazgos Detectados

| Sev. | Hallazgo | Ubicación | Impacto / Estado | Fix Sugerido / Resolución |
| :--- | :--- | :--- | :--- | :--- |
| **`P1`** | **`[Resuelto — Sprint 1]` Fuga de `isGuestDemoMode()` en `supabase-custom-inpc.ts`** | `src/lib/supabase/supabase-custom-inpc.ts`, `ActivosFijosBajaModal.tsx` | Evitaba errores de red/RLS en modo Demo cuando `shouldUseCloudInpc()` era `true`. | Guardas `isGuestDemoMode()` aplicadas en el Sprint 1. |
| **`P1`** | **`[Resuelto — Sprint 1]` Guardas incompletas de `isGuestDemoMode()` en `supabase-ronda11.ts`** | `src/lib/supabase/supabase-ronda11.ts`, `supabase-ronda11-helpers.ts`, `CompanyContext.tsx` | Plantillas, segmentos y `resolveClientDespachoNameWithClient` disparaban llamadas Cloud/API en Demo. | Guardas `isGuestDemoMode()` completadas en el Sprint 1. |
| **`P2`** | **`[Resuelto — Sprint 2]` Triggers `enforce_period_lock` sobre tablas bancarias en Postgres** | `supabase/migrations/` (`bank_statement_matches`, `bank_reconciliation_closures`) | Escrituras directas por PostgREST no disparaban trigger de candado de periodo. | Triggers `enforce_period_lock` agregados sobre tablas bancarias en el Sprint 2. |
| **`P2`** | **`[Resuelto — Sprint 1]` `upsert69BBatchToCloud` sin guarda `isGuestDemoMode()`** | `src/lib/supabase/supabase-cxc-sat.ts`, `Importar69BModal.tsx` | Invocaba `sat-status-verify` si `isSupabaseConfigured` era `true` durante Demo. | Guarda `isGuestDemoMode()` añadida en el Sprint 1. |
| **`P3`** | **Multiplicación float previa a `Math.round` en auxiliares fiscales** | `annual-tax-assets.helper.ts:148`, `auto-poliza-credit-note-fx.ts:31`, `auto-poliza-related.ts:166` | Se multiplica `baseCents * factor` en float antes de redondear (diferencia máxima de 1 centavo; `validateDoubleEntryMovements` cuadra las pólizas). | Estandarizar y documentar redondeo bancario/fiscal uniforme. |
| **`P3`** | **`ENTITY_TABLE_PREFIXES` no cubre rutas `:id` secundarias en middleware global** | `src/server/api.ts:32-38` | `DELETE /third-parties/:id`, `PUT/DELETE /poliza-templates/:id` y `PUT/DELETE /business-segments/:id` delegan la validación a `assertRouteCompanyAccess` del handler en lugar del middleware global. | Incluir los prefijos en `ENTITY_TABLE_PREFIXES` para defensa en profundidad. |

---

## 3. Fricciones de Workflow End-to-End (Contador Público)

*(Simulación estática de ciclo mensual y cierre anual para PM Régimen General y RESICO; `No verificado en vivo (análisis de código)`.)*

### Etapa 1: Alta de empresa con CSF y migración de catálogo
* **`[Resuelto — Sprint 3]` Migración integral desde CONTPAQi**: El nuevo Asistente de Migración CONTPAQi de 3 pasos (`src/views/ajustes/ContpaqMigrationWizardModal.tsx`, `useContpaqMigrationWizard.ts`, accesible desde `AjustesRespaldosTab.tsx`) guía: 1) Catálogo y saldos iniciales (CSV, TXT CONTPAQi, Anexo 24 `CT.xml`/`BN.xml`), 2) Histórico de pólizas incluyendo `PL.xml` (`polizaAnexo24PlParser.ts`) y extracción de UUIDs `AD` (`polizaImportFormats.ts`), y 3) Validación de cuadre (`computeDashboardTrialBalanceSummary`).
* **[P2] Alta en wizard inicial `CUSTOM` + edición de saldo inicial con candado de Enero** (`WizardStep2Catalog.tsx`, `AccountEditorModal.tsx`): Para empresas nuevas que migran en el onboarding inicial o corrigen saldos iniciales cuando Enero está bloqueado, sigue requiriéndose pasar por `/ajustes` o `/cuentas`. *Solución:* Enlace directo al candado P01 o póliza de ajuste de apertura guiada.

### Etapa 2: Bóveda ADD, cancelados/EFOS 69-B y contabilización masiva
* **`[Resuelto — Sprint 2]` Contabilización en lote con segmento y vista previa**: `CfdiBatchActionBar` y `CfdiBatchPreviewModal` ahora permiten seleccionar `businessSegmentId` y revisar la vista previa antes de ejecutar el lote.
* **[P2] Terceros extranjeros (`XEXX010101000`) requieren coincidencia exacta de nombre** (`src/views/cfdi/useCfdiContabilizarRules.ts:90-99`): Variaciones mínimas en la razón social del XML impiden empatar `matchedThirdParty`, omitiendo regla y `TaxID` para Anexo 24 (`CompExt`). *Solución:* Matching normalizado/difuso o selector rápido de proveedor extranjero.
* **[P2] Alertas de CFDIs cancelados con póliza viva sin acción directa en Balanza/Tablero** (`src/views/reportes/BalanzaTab.tsx`, `DashboardTieoutCard.tsx`): Detectan el problema pero no ofrecen botón para generar póliza inversa ahí mismo. *Solución:* Acción directa que invoque `reverseCancelledCfdiPoliza` o abra la póliza vinculada.

### Etapa 3: Pólizas manuales, plantillas, segmentos y consulta de auxiliar
* **`[Resuelto — Sprint 3]` Flujo de revisión y aprobación de pólizas (`BORRADOR → REVISADA → APROBADA`)**: Implementado en `polizas-review.repo.ts`, `supabase/migrations/20261212000001_sprint3_poliza_approval_workflow.sql`, `PolizaCardItem.tsx` y `PolizaCardActions.tsx`, bloqueando a `AUXILIAR` la edición/eliminación de pólizas `APROBADA`.
* **[P2] Sin asignación masiva de segmento en póliza multi-partida** (`src/views/polizas/PolizaEditorModal.tsx`, `PolizaMovementRow.tsx`): `businessSegmentId` se asigna renglón por renglón. *Solución:* Botón "Aplicar segmento a todas las partidas".
* **[P2] Reclasificación de cuentas aislada en `/cuentas`** (`src/views/catalogo/ReclassifyAccountModal.tsx` vs. `PolizasView.tsx`): No es accesible desde el menú `Herramientas` de `/polizas`. *Solución:* Exponer `ReclassifyAccountModal` en `PolizasView`.
* **[P3] Pérdida de contexto al navegar Reportes → Auxiliar → Póliza** (`src/components/account-ledger/AccountLedgerModal.tsx`, `AuxiliaresDiarioTab.tsx`): Al volver de `/polizas` a `/reportes`, los filtros locales se reinician. *Solución:* Persistir filtros en URL search params.

### Etapa 4: Bancos (CSV/PDF), conciliación 1:1 / N:1 / N:M y pólizas desde banco
* **`[Resuelto — Sprint 1]` Tablero audita todas las cuentas bancarias `102*`**: `useDashboardManager.ts` consolida el estado de conciliación sobre todas las cuentas `102*` afectables en lugar de solo `102-01-001`.
* **`[Resuelto — Sprint 2]` Mapeador interactivo de CSV bancario**: `BankCsvMapperModal` permite mapear columnas CSV personalizadas directamente en `ConciliacionBancosTab` cuando el lector PDF IA no aplica o falla.
* **[P2] Traspasos entre cuentas propias (MXN ↔ USD) sin emparejamiento cruzado** (`src/views/fiscal-bancos/ConciliacionBancosTab.tsx`): La conciliación opera aislada por `effectiveBankId`. *Solución:* Flujo dedicado de traspaso entre cuentas `102*` ligando cargo y abono con una sola póliza.

### Etapa 5: DIOT A-29, Papel Día 17, Activos Fijos, Nómina y CxC/CxP
* **`[Resuelto — Sprint 2]` Sincronización entre Día 17 y Declaración Anual**: Pérdidas por amortizar y pagos provisionales previos quedan sincronizados entre `PapelDia17Tab` y `DeclaracionAnualTab`.
* **[P2] Corrección de DIOT obliga a cambiar de pestaña** (`src/views/fiscal-bancos/DiotDeclaracionTab.tsx`, `PadronProveedoresTab.tsx`): `tipoTercero`/`tipoOperacion` no son editables inline desde `DiotSuppliersTable`. *Solución:* Edición rápida del tercero en drawer/modal desde la fila DIOT.
* **[P2] Nómina 1.2 vs. Provisión SUA/ISN en flujos separados** (`src/views/fiscal-bancos/NominaImssTab.tsx`, `CfdiBatchActionBar.tsx`): Sin checklist unificado del cierre mensual de nómina. *Solución:* Mostrar estatus de contabilización de CFDIs de nómina del periodo en `NominaImssTab`.

### Etapa 6: Reportes, Anexo 24 v1.3, Dossier y Cierre Anual P13
* **`[Resuelto — Sprint 2]` Descarga unificada `.xlsx`/`.zip` en Dossier de Entregables**: `DossierEntregablesTab` y `ExecutiveDeliverablePackageModal` ya permiten exportar la carpeta de cierre unificada.
* **`[Resuelto — Sprint 1]` `ZIP Mensual (CT + BN)` unificado**: `Anexo24Tab.tsx` utiliza `buildSatAnexo24CombinedMonthlyZip` en una sola descarga.
* **[P2] Cierre Anual P13, Mes 13 y Asamblea P01–P04 fragmentados** (`PolizasView.tsx`, `DeclaracionAnualTab.tsx`, `AsambleaTraspasoModal.tsx`): Pasos repartidos entre `/polizas` y `/reportes` sin checklist guiado. *Solución:* Stepper guiado de Cierre Anual (P13 → Balanza 13 → Anual → Asamblea P01–P04).

---

## 4. Oportunidades de UI/UX y Ergonomía Contable

*(Análisis estático de código; `No verificado en vivo (análisis de código)`.)*

### Fortalezas Existentes
* Atajos productivos en pólizas (`PolizaMovementRow.tsx`: `F4` IVA 16%, `F3`/`"` Ditto; `PolizaMovementAmountCells.tsx`: `Enter` secuencial Cargo → Abono → siguiente fila; `PolizaEditorModal.tsx`: `Insert`, `Ctrl/Cmd+Enter`, `Ctrl+S`, `Alt+1..3`; `usePolizasKeyboardShortcuts.ts`: `Alt+N`, `F3`/`/`/`Alt+F`).
* Primitivas accesibles: `ModalShell.tsx` (`<dialog closedby="any">`, restauración de foco), `TableShell.tsx` (`role="region"`, `<caption>` oculta), `ToastContext.tsx` (`popover="manual"` `#toast-portal-popover` siempre sobre `<dialog>`, WCAG AAA), `AccountPickerCombobox.tsx` (`FloatingPortal` + virtualización) y `friendly-error.ts`.

### A. Quick Wins (< 1 día)

1. **`[Resuelto — Sprint 1]` Auto-commit accidental de la primera cuenta en `AccountPickerCombobox` al tabular sin escribir**: Corregido en `AccountPickerCombobox.tsx` para confirmar solo cuando hay texto o navegación explícita con flechas.
2. **`[Resuelto — Sprint 1]` Foco automático inicial en `PolizaEditorModal` al abrir captura**: `conceptoInputRef` recibe foco automático al abrir captura.
3. **`[Resuelto — Sprint 3]` `DashboardTrendSection.tsx` envuelto en `TableShell`**: `src/views/dashboard/DashboardTrendSection.tsx` ahora usa `<TableShell caption={...}>` manteniendo la envoltura `.visually-hidden` para `350x680`.
4. **`[Resuelto — Sprint 1]` `friendly-error.ts` traduce códigos de negocio/SAT frecuentes y errores de cuota**: Reglas explícitas agregadas en `toFriendlyErrorMessage`.
5. **`[Resuelto — Sprint 1]` Soporte de atajo `Ctrl+S` además de `Ctrl+Enter` en Pólizas**: `PolizaEditorModal.tsx` intercepta `Ctrl/Cmd+S` para guardar la póliza válida.

### B. Mejoras Estructurales (1–3 días)

1. **`[Resuelto — Sprint 1]` Protección `beforeunload` ante cierre/recarga accidental con datos sin guardar**: Implementado el hook reutilizable `useUnsavedChangesGuard` para formularios activos con cambios pendientes.
2. **`[Resuelto — Sprint 3]` Ergonomía de tabla ancha en `PolizaMovementsTable` a `1280px` / `1366px`**: `PolizaEditorModal.tsx` ampliado a `maxWidth="6xl"`, con anchos optimizados en `PolizaMovementsTable.tsx` y `PolizaMovementRow.tsx` (`min-w-[220px] xl:min-w-[250px]` en cuenta, `w-24` en referencia, `min-w-[170px] xl:min-w-[200px]` en concepto).
3. **`[Resuelto — Sprint 3]` `EmptyState` accionable en `BalanzaTab.tsx`** (y pendiente opcional en `ConciliacionBancosTab.tsx`): `BalanzaTab.tsx` incorpora CTA directo `"Ir a Catálogo de Cuentas"` (`/cuentas`) cuando la balanza está vacía.
4. **`[Resuelto — Sprint 3]` Navegación de teclado en filas de `CfdiTable.tsx`**: `<tr>` soporta `tabIndex={0}`, `Space` para selección múltiple (con `Shift`) y `Enter` para abrir el visor XML.

---

## 5. Evaluación Comparativa: LibrePaq Pro vs. CONTPAQi Contabilidad

### 1. Matriz Comparativa Detallada (Actualizada post-Sprints 1–3)

| Capacidad | CONTPAQi Contabilidad | LibrePaq Pro | Estado | Qué falta para cerrar la brecha |
| :--- | :--- | :--- | :--- | :--- |
| **Infraestructura y Nube** | Cliente-servidor Windows (SQL Server local/LAN); requiere VPN/RDP remoto. | SPA web cloud-native (React 19 + Supabase PostgreSQL + RLS + Edge Functions) + modo local SQLite/Hono + Sandbox Demo. | **Supera** | Soporte multi-región / app desktop opcional o modo offline unificado al cloud. |
| **ADD y Descarga Masiva SAT** | ADD maduro con descarga programada local, visor XML/PDF y asociación masiva probada. | Bóveda ADD (`AddCfdiView`), `sat-soap-sync` (SOAP v1.5 con `AMBOS`, `completed_package_ids`, backoff exponencial), cron (`sat-sync-cron.yml`), `sat-status-verify` (vigencia + EFOS 69-B), `CfdiInvoicePreviewModal` y exportación ZIP. | **Empate** *(con matiz)* | Orquestación SAT desatendida en SQLite local (descartada en `MAY-01`) y mayor madurez en volúmenes extremos (`>10k` XML/mes por RFC). |
| **Pólizas Masivas y Multi-Moneda** | Pre-pólizas configurables, contabilización masiva, multi-moneda, pedimentos y segmentos. | `accounting_rules` (`auto-poliza-rules.ts`), batch auto-poliza con selector de segmento/preview (`CfdiBatchPreviewModal`), REP `P`/Notas `E`, multi-moneda + FX, `PedimentoEditorModal`, `AsambleaTraspasoModal`, captura en centavos. | **Empate** | Reglas por palabras clave en concepto/descripción XML y prorrateo automático multi-segmento por línea. |
| **Catálogo e Importación Histórica** | Estándar de facto en México; importación/exportación nativa TXT/XML multi-ejercicio. | `ContpaqMigrationWizardModal` (3 pasos: Catálogo/Saldos `CT`/`BN`/`TXT`/`CSV` + Histórico de Pólizas `PL.xml`/`TXT` con UUIDs `AD` + Validación de cuadre), `replace_company_catalog_atomic`. | **Empate** *(con matiz)* | Conectividad directa a bases SQL Server de CONTPAQi sin exportar `.txt`/`.xml` intermedios. |
| **Conciliación Bancaria** | Conciliación por layout bancario; sin extracción IA nativa de PDF. | CSV con mapeador interactivo (`BankCsvMapperModal`) + **extracción PDF con Gemini 2.5 Flash**, cruce 1:1, N:1 y N:M (`apply_bank_nm_matches_atomic`), pólizas desde banco. | **Supera** | Sin Open Finance (descartado en `MAY-02` por ROI); depende de cuota de Gemini para PDFs atípicos. |
| **Anexo 24, DIOT, Día 17 y Anual** | Anexo 24 v1.3, DIOT, cédulas básicas; cálculo fiscal detallado suele hacerse en Excel. | Anexo 24 v1.3 (`CT/BN/BC/PL/XF/XC`) con validación `xmllint` en CI y `XMLValidator` en navegador; DIOT A-29 multi-tasa; Papel Día 17 sincronizado con Declaración Anual; amarre 3 vías. | **Supera** | Recordatorios programados de vencimientos fiscales y validación XSD WASM completa offline en navegador. |
| **Nómina, Activos e Inventarios** | Integración con CONTPAQi Nóminas; control básico de activos; requiere Comercial para PEPS/kardex. | `NominaImssTab` (amarre Nómina 1.2 + SUA/ISN), `ActivosFijosTab` (INPC, bajas, RESICO PM, póliza mensual), `InventarioCostoTab` (`ANALITICO`/perpetuo). | **Brecha Menor** | LibrePaq **no timbra nómina** ni lleva kardex/valuación PEPS/Costo Promedio por SKU. |
| **Multiusuario, RBAC y Portal Cliente** | Licenciamiento por usuario concurrente/equipo; sin portal web nativo para el cliente. | RBAC nativo (`SOCIO`, `CONTADOR`, `AUXILIAR`, `CLIENTE_LECTURA`) con RLS, **aprobación de pólizas** (`BORRADOR → REVISADA → APROBADA`), `DespachoMonitorPanel`, bitácora, portal solo lectura y `SuperAdminView`. | **Supera** | Notificaciones proactivas al cliente cuando su Dossier mensual esté listo. |
| **Reportes a la Medida y Hoja Electrónica** | **Hoja Electrónica (Excel)** con fórmulas en vivo contra SQL Server y editor de reportes. | Reportes financieros completos (Balanza, ER 7/12 col, BG, Auxiliares, NIF B-2/B-4), Dossier `.xlsx`/`.zip`, sin add-in Excel en vivo ni constructor de reportes custom. | **Bloqueante** *(en despachos grandes)* | Constructor de reportes personalizados y API/conector Excel (PowerQuery / Add-in). |
| **Respaldos y Continuidad** | Respaldo `.bak` SQL Server local/programable. | Exportación/restauración JSON por empresa (`CompanyBackupBundle` + `restore_company_backup_atomic`), telemetría Sentry + Edge (`MAY-06`), CI con E2E (`MAY-04`). | **Brecha Menor** | **Respaldos cifrados programados en Supabase Storage** y respaldo masivo de todo el despacho en 1 clic. |

### 2. Puntuación de Preparación (0–100, post-Sprints 1–3)
* **Contabilidad Core:** `92 / 100` *(+6 tras flujo de aprobación de pólizas, migrador CONTPAQi 3 pasos y `PL.xml`)*
* **Cumplimiento SAT:** `92 / 100` *(+2 tras sincronización Día 17 ↔ Anual y ZIP mensual unificado)*
* **Tesorería / Bancos:** `92 / 100` *(+4 tras auditoría multi-cuenta `102*`, `BankCsvMapperModal` y triggers de candado en Postgres)*
* **Experiencia de Despacho:** `90 / 100` *(+8 tras flujo `BORRADOR → REVISADA → APROBADA`, Dossier `.xlsx`/`.zip` y mejoras de captura/UX)*
* **Estabilidad Técnica:** `88 / 100` *(+8 tras cierre de guardas `isGuestDemoMode()`, `beforeunload` y suite `bun test` 1212/1212 + `test:e2e` en verde)*

### 3. Veredicto por Perfil (Actualizado)
1. **PyME / Persona Física — `LISTO PARA SUSTITUIR`**: Supera a CONTPAQi en costo total, acceso web sin servidores/VPN, conciliación PDF/CSV, y cálculo integrado de Día 17 / RESICO / Declaración Anual.
2. **Despacho Pequeño-Mediano (5–50 RFCs) — `LISTO PARA SUSTITUIR`**: Con el flujo de aprobación de pólizas (`BORRADOR → REVISADA → APROBADA`), el asistente de migración CONTPAQi de 3 pasos, el semáforo de despacho y el Dossier descargable, cubre la operación diaria completa *(con mejoras opcionales de retención como respaldos programados en Storage y recordatorios de vencimientos)*.
3. **Despacho Grande / Corporativo (50+ RFCs) — `BRECHAS RESTANTES`**: Persisten dos brechas relevantes para corporativos: ausencia de **Hoja Electrónica / conector Excel en vivo** y **constructor de reportes a la medida** (además de kardex PEPS por SKU para empresas comerciales complejas).

---

## 6. Plan de Acción Restante (Ítems Pendientes)

Ordenado por relación **Impacto / Esfuerzo** sobre los elementos que permanecen abiertos tras los Sprints 1–3:

1. **[Alto Impacto / Bajo Esfuerzo] Respaldos cifrados programados en Supabase Storage**: Automatizar respaldo periódico cifrado en Storage con verificación de restauración y botón de respaldo masivo del despacho.
2. **[Alto Impacto / Bajo Esfuerzo] Recordatorios programados de vencimientos fiscales**: Alertas automáticas (Día 17, DIOT, Cierre Anual) vía webhook/email para contadores y notificación de Dossier listo para `CLIENTE_LECTURA`.
3. **[Alto Impacto / Esfuerzo Medio] Ampliar motor de `accounting_rules`**: Coincidencia por palabras clave en concepto/descripción XML y prorrateo porcentual automático entre múltiples segmentos de negocio.
4. **[Muy Alto Impacto / Esfuerzo Alto] Conector Excel (PowerQuery / Add-in) y Constructor de Reportes Personalizados**: Cerrar la brecha de la Hoja Electrónica de CONTPAQi para despachos grandes y corporativos.
5. **[Impacto Medio / Esfuerzo Medio] Ampliar cobertura E2E en navegador (`scripts/e2e-smoke.ts`)**: Extender la suite a flujos de Conciliación Bancaria N:M, DIOT, Día 17, aprobación de pólizas y cambio multi-empresa.
6. **[Impacto Medio / Esfuerzo Alto] Submódulo de Kardex / Valuación de Inventarios (PEPS / Costo Promedio por SKU)**: Cubrir control detallado de inventarios sin depender de sistemas externos en empresas comerciales.
