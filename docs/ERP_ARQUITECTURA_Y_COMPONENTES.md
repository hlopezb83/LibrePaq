# Arquitectura y Componentes de LibrePaq Pro ERP

Este documento describe la arquitectura técnica, el stack tecnológico, los flujos de datos, los componentes transversales y los módulos funcionales de **LibrePaq Pro ERP**, un sistema de contabilidad electrónica, gestión fiscal (CFDI 4.0, DIOT, Anexo 24, Día 17, Declaración Anual) y administración multi-empresa orientado a despachos contables y contribuyentes en México.

---

## 1. Visión General y Stack Tecnológico

LibrePaq Pro ERP está diseñado como una aplicación web SPA (Single Page Application) en React + TypeScript con una capa de abstracción de API que soporta **tres modos de ejecución** sin cambiar la lógica de las vistas:

1. **Modo Local (Bun + Hono + SQLite)**: Para desarrollo local o despliegue autocontenido mediante `server.ts`.
2. **Modo Cloud (Supabase BaaS)**: PostgreSQL con Row Level Security (RLS), RPCs atómicos `SECURITY DEFINER`, autenticación y Deno Edge Functions.
3. **Modo Sandbox / Demo Interactivo**: Almacenamiento en memoria del navegador (`GuestDemoState`) con motores contables ejecutados en el cliente, sin requerir backend ni cuenta.

### Stack Tecnológico (`package.json`, `vite.config.ts`)

| Capa | Tecnologías y Librerías Principales |
| :--- | :--- |
| **Runtime y Build** | **Bun** (`bun --bun vite build`, `bun run server.ts`, `bun test`), **Vite 8.4** con `@vitejs/plugin-react` y `@tailwindcss/vite` (**Tailwind CSS v4**). |
| **Frontend Core** | **React 19.3**, **TypeScript 7**. |
| **Enrutamiento y Estado Remoto** | **TanStack Router 1.170**, **TanStack Query 5.108**. |
| **Tablas, Virtualización y UI** | **TanStack Table 9.3**, **TanStack Virtual 3.14**, **Floating UI** (`@floating-ui/react`), **Lucide** (iconografía), **Sonner** (notificaciones toast). |
| **Observabilidad y Validación** | **Sentry** (`@sentry/react` + `@sentry/vite-plugin`), **Zod**. |
| **Utilidades de Dominio** | `fast-xml-parser` (parseo CFDI y XML SAT), `fflate` (compresión ZIP para Anexo 24 y bóveda), `write-excel-file` (exportación `.xlsx` en navegador), `qrcode` (códigos QR). |
| **Backend Local y Cloud** | **Hono 4.13** + `bun:sqlite` (local), **Supabase JS 2.119** + PostgreSQL + Deno Edge Functions (cloud), scripts de despliegue en **Firebase Hosting**. |

### Puntos de Entrada (`server.ts`, `vite.config.ts`, `src/main.tsx`)

- **Servidor de Producción (`server.ts`)**: Crea una aplicación Hono que monta `./src/server/api` en `/`, sirve los archivos estáticos compilados en `./dist` y aplica fallback SPA hacia `./dist/index.html` escuchando en `PORT || 3000`.
- **Servidor de Desarrollo y Empaquetado (`vite.config.ts`)**: Define el plugin `honoApiPlugin()` para interceptar peticiones `/api/*` durante `vite` serve y delegarlas directamente a `./src/server/api`. En producción segmenta los bundles de terceros (`vendor-sentry`, `vendor-react`, `vendor-tanstack`, `vendor-icons`, `vendor-xml-utils`).
- **Cliente Web (`src/main.tsx`)**: Inicializa Sentry integrado con el router (`initSentry(router)`), configura `QueryClient` (`staleTime` de 5 minutos, `gcTime` de 15 minutos, `refetchOnWindowFocus: false`, `retry: 1`) y monta `<QueryClientProvider><RouterProvider router={router} /></QueryClientProvider>` con captura global `onUncaughtError` hacia Sentry.

---

## 2. Arquitectura General y Flujos de Datos

### Despacho Dinámico de API (`src/lib/api-client.ts`)

Todas las vistas y hooks consumen datos a través de `apiClient` (y clientes especializados como `accountingRulesClient`, `annualTaxClient`, `bankN1Client`, `inventoryClient` y `workspaceRbacClient`).

`apiClient` está implementado como un **`Proxy`** de JavaScript que enruta cada llamada en tiempo de ejecución según el entorno activo, además de proteger las mutaciones verificando `isReadOnlyWriteBlocked()` (`src/lib/support-impersonation.ts`):

```mermaid
flowchart TD
    UI["Vistas y Hooks (TanStack Query)"] --> Proxy["apiClient / Clientes de Dominio (Proxy + Guard Solo Lectura)"]
    Proxy -->|"1. isGuestDemoMode() == true"| Sandbox["guestDemoApi (src/lib/sandbox/)<br/>Estado en memoria + Motores en cliente"]
    Proxy -->|"2. shouldUseSupabase == true<br/>(isSupabaseConfigured y no localhost, o ?cloud=true)"| Cloud["supabaseCloudApi (src/lib/supabase/)<br/>PostgREST + RPCs + Edge Functions"]
    Proxy -->|"3. Fallback local"| Local["localApiClient (src/lib/api/*.api.ts)<br/>REST /api/* via fetchWithTimeout"]
    Local --> Hono["Hono REST API (src/server/api.ts)"]
    Hono --> SQLite[("SQLite (bun:sqlite)<br/>data/libre-contpaq.sqlite")]
```

### Modo Sandbox / Demo Interactivo (`src/lib/sandbox/`)

- **Activación**: Controlado por `isGuestDemoMode()` y `setGuestDemoMode()` en `guest-demo-mode.ts` (persistido en `localStorage` bajo la llave `librepaq_guest_demo_active`).
- **Estado y Semillas**: `guest-demo-store.ts` mantiene un objeto `GuestDemoState` completo en memoria sembrado con `CANONICAL_DEMO_COMPANY_ID` (`sandbox-demo-constants.ts`), un catálogo `SAT_STANDARD`, póliza de apertura y CFDIs de muestra (`sandbox-demo-seeder.ts`).
- **Ejecución**: `guest-demo-api.ts` (apoyado por `guest-demo-polizas-cfdi.ts`, `guest-demo-bank-and-ops.ts`, `guest-demo-bank-ops.ts`, `guest-demo-fiscal-assets.ts`, `guest-demo-extras.ts`, `guest-demo-company.ts`, `guest-demo-n1.ts` y `guest-demo-rbac.ts`) ejecuta los motores contables compartidos (`src/shared/engine/`) directamente en el navegador. Las operaciones no disponibles en demo lanzan `DEMO_SANDBOX_UNSUPPORTED`.

### Utilidades Transversales y Dominio Compartido (`src/shared/`, `src/lib/`)

- **Dominio Compartido (`src/shared/`)**:
  - `types.ts` (reexporta `types/core.types.ts` y `types/fiscal.types.ts`), además de módulos tipados para reglas contables (`accounting-rules`), impuesto anual (`annual-tax`), conciliación N:1 (`bank-n1`), costo de ventas (`cost-of-sales`), CxC/CxP (`cxc-sat`), RBAC de despacho (`despacho-rbac`), estados financieros extendidos (`extended-statements`), nómina (`payroll-summary`) y segmentos/plantillas (`ronda11`).
  - `shared/catalogs/`: Catálogos fiscales y contables del SAT (códigos agrupadores, INPC, etc.).
  - `shared/engine/`: Motores puros de cálculo contable y fiscal compartidos entre frontend, sandbox y backend.
- **Helpers de Cliente (`src/lib/`)**:
  - `excel-export.ts` (y submódulos `excel-deliverable-sheets.ts`, `excel-dia17-sheet.ts`, `excel-er12-sheet.ts`, `excel-bancarios-cxc-sheets.ts`, `excel-extended-sheets.ts`): Generación de libros `.xlsx` en navegador con `write-excel-file/browser`.
  - `friendly-error.ts`: Traducción de errores técnicos (PostgREST, RLS, red) a mensajes claros en español contable.
  - `formatters.ts`, `decimal-input.ts`, `support-impersonation.ts`, `sentry.ts`, `sentry-sanitizer.ts`, `analytics.ts`, `route-prefetcher.ts`.

---

## 3. Contextos Globales, Enrutamiento y Componentes Transversales

### Enrutamiento (`src/router.tsx`)

El árbol de rutas utiliza **TanStack Router** con carga diferida (`lazyRouteComponent`), precarga por intención (`defaultPreload: 'intent'`), normalización de query params (`validateStringSearch`) y fallback 404 (`NotFoundRouteFallback`).

`rootRoute` envuelve toda la aplicación en la jerarquía de contextos:
`<AuthProvider> -> <CompanyProvider> -> <ToastProvider> -> <UIModalProvider>`
y renderiza `<SentryContextSync />`, `<TopLoadingBar />` y `<AppShell><Outlet /></AppShell>` (protegido por `RootErrorFallback`).

| Grupo | Rutas | Vista / Componente | Notas de Acceso |
| :--- | :--- | :--- | :--- |
| **Públicas / Entrada** | `/landing`, `/privacy`, `/terms`, `/reset-password`, `/` | `LandingPageView`, `IndexView`, etc. | `/` actúa como entrada pública o al ERP según el estado de autenticación. |
| **Operativas (con guard)** | `/add`, `/polizas`, `/cuentas`, `/ajustes`, `/despacho` | `AddCfdiView`, `PolizasView`, `CatalogoCuentasView`, `AjustesView`, `DespachoMonitorRoutePage` (`DespachoMonitorPanel`) | Envueltas en `withOperationalRouteGuard`; redirigen a `isReadOnlyClient` hacia `/reportes`. `/despacho` valida además `canManageFiscalConfig`. |
| **Compartidas / Especiales** | `/fiscal-bancos`, `/reportes`, `/admin` | `DiotBancosView`, `ReportesView`, `SuperAdminView` | `/reportes` y `/fiscal-bancos` aplican restricciones de pestañas para portal de cliente (`CLIENTE_LECTURA`). `/admin` valida acceso de plataforma. |

### Contextos Globales (`src/context/`)

1. **`AuthContext.tsx` (+ `authHelpers.ts`)**:
   - Gestiona la sesión de Supabase Auth, el modo demo invitado (`librepaq_guest_demo`), los roles de plataforma (`PlatformRole`: `NONE`, `SUPERADMIN`, `SUPPORT_READONLY`, etc.), el bloqueo por cuenta suspendida y los permisos de impersonación de soporte.
   - Limpia la caché de `QueryClient` al cambiar de usuario o alternar el modo demo.
2. **`CompanyContext.tsx` (+ `companyContextHelpers.ts`, `companyPeriodStorage.ts`)**:
   - Resuelve el espacio de trabajo (workspace) activo, aprovisiona automáticamente el workspace y atribución publicitaria en el registro, acepta invitaciones RBAC pendientes y consulta la lista de empresas (`companies`).
   - Gestiona la sesión de soporte (`supportSession`), calcula el rol efectivo en la empresa (`effectiveCompanyRole`: `OWNER | SOCIO | CONTADOR | AUXILIAR | CLIENTE_LECTURA`) junto con las banderas `isReadOnlyClient` y `canManageFiscalConfig`.
   - Persiste `activeCompanyId` y los periodos visualizados por empresa (`viewedPeriods`), exponiendo la mutación `updatePeriod`.
3. **`ToastContext.tsx`**:
   - Envuelve `sonner` dentro de un portal en capa superior (`popover="manual"` en `#toast-portal-popover`) para asegurar que los avisos queden por encima de modales nativos `<dialog>`. Agrega automáticamente la acción `"Copiar reporte"` en errores.
4. **`UIModalContext.tsx`**:
   - Centraliza la apertura y cierre de los modales globales (`COMPANY_WIZARD`, `COMPANY_SWITCHER`, `SHORTCUTS`, `AUTH`, `DELIVERABLES` con `deliverablesTab`, `COMMAND_PALETTE`) y el auxiliar global de cuenta (`globalLedgerAccountId` mediante `openLedger` / `closeLedger`).

### Hooks Compartidos (`src/hooks/`)

- `useCopyToClipboard`: Copia al portapapeles con estado temporal `copiedKey`.
- `useDialogLightDismiss`: Cierre al hacer clic en el backdrop para elementos `<dialog closedby="any">`.
- `useSubmitLock`: Bloqueo síncrono basado en `useRef` para evitar doble envío en mutaciones.
- `useTablistKeyboard`: Navegación por teclado compatible con WAI-ARIA (`Arrow`, `Home`, `End`) en pestañas.

### Shell y Componentes Transversales (`src/components/`)

- **Marco Principal (`AppShell.tsx` + `src/components/shell/`)**:
  - Estructura la interfaz con `AppShellSidebar` (ítems de `appShellNavItems.ts` filtrados por rol), `AppShellTopHeader` / `ExecutiveTopHeader`, `AppShellFooter` y `TopLoadingBar` (precarga en reposo de rutas y modales).
  - Muestra banners contextuales: `GuestDemoBanner`, `SupportModeBanner`, `ReadOnlyRoleBanner`, `PeriodLockedBanner` y `BroadcastBanner`, además del diálogo `PeriodLockConfirmDialog`.
  - `useAppShellData` consulta cuentas, pólizas (al abrir `Cmd+K`), candados de periodo, CFDIs pendientes y líneas bancarias sin conciliar. `useAppShellKeyboard` registra atajos globales (`Ctrl+K`, `Alt+1..N`, navegación entre periodos).
- **Modales Globales (`AppShellModals.tsx`)**: Monta de forma diferida los diálogos `<dialog>` conectados a `UIModalContext`:
  - **`auth/AuthModal`**: Inicio de sesión/registro por correo, Google OAuth, recuperación de contraseña, panel de sesión activa y traductor de errores.
  - **`company-switcher/CompanySwitcherModal`**: Buscador de empresas, temas de color por RFC (`companyThemes`) y confirmación de cambio de empresa.
  - **`command-palette/CommandPaletteModal`**: Búsqueda difusa (`Ctrl+K`) sobre rutas, cuentas, pólizas, empresas, periodos y acciones rápidas.
  - **`onboarding/CompanyOnboardingWizardModal`**: Asistente de 5 pasos para alta de empresa (Identidad con validación RFC Módulo 11 y autocompletado por XML/CSF, Preset de catálogo, Bancos, FIEL, Revisión).
  - **`account-ledger/AccountLedgerModal`**: Auxiliar de cuenta / Libro Mayor global invocable desde cualquier vista con `openLedger(accountId)`, con presets de periodo y exportación CSV/XLSX.
  - **`deliverables/ExecutiveDeliverablePackageModal`**: Centro de entregables ejecutivos en 6 pestañas (Dossier/Ratios, Balanza, Resultados, Balance, NIF B-2/B-4 y Aging, Día 17, Configuración/Branding) con impresión y exportación CSV.
  - **`keyboard-shortcuts/KeyboardShortcutsModal`**: Referencia buscable de atajos filtrada por rol.
- **Componentes Reutilizables**:
  - `account-picker/AccountPickerCombobox`: Selector virtualizado de cuentas (`@tanstack/react-virtual` + `@floating-ui/react`) usado en pólizas y reglas.
  - `workspace/WorkspaceEmptyView` + `SandboxDemoBanner`: Estado vacío para despachos (renombrar workspace, abrir wizard, aprovisionar demo sandbox o restaurar respaldo).
  - `ui/`: Primitivas del sistema de diseño (`Button`, `ModalShell`, `SectionCard`, `TableShell`, `FormControls`, `TabBar`, `KpiCard`, `StatusBadge`, `AlertBanner`, `EmptyState`, `LoadingState`, `DropdownMenu`, `SegmentedControl`, `InlineConfirm`, `CopyableChip`, `Kbd`).

---

## 4. Módulos Funcionales del ERP

### 4.1 Dashboard (`src/views/DashboardView.tsx`, `src/views/dashboard/`)
- **Propósito**: Resumen financiero ejecutivo de la empresa y periodo activos, seguimiento del ciclo de cierre mensual, amarre 3 vías (SAT ↔ Contabilidad ↔ DIOT), alertas EFOS (Art. 69-B CFF) y contabilización automática de CFDIs en 1 clic o por lote. Incluye modo restringido para portal de clientes (`isReadOnlyClient`).
- **Arquitectura interna**:
  - `useDashboardManager` (`useDashboardManager.ts`) orquesta consultas de React Query (`apiClient.getDashboard`, `getAccounts`, `getThirdParties`, `getBankReconciliation`, `getPeriodLock`, `getFiscalWorkpaper`), calcula indicadores derivados (`computeDashboardCashCoverage`, `computeDashboardTrialBalanceSummary`, `computeEfosDashboardSummary`) y expone mutaciones protegidas con `useSubmitLock` (`autoPolizaMutation`, `batchAutoPolizaMutation`).
  - Componentes clave: `DashboardHeaderBar`, `DashboardClientPortalSection`, `DashboardOnboardingBanner`, `DashboardKpisGrid`, `DashboardAuditBar`, `DashboardClosingCycle` (5 pasos: ADD y e.firma -> Pólizas/Partida Doble -> Conciliación Bancaria -> Cédula Fiscal Día 17 -> Balanza/Cierre SAT), `DashboardTieoutCard` + `DashboardTieoutDetail` (ejecuta `computeThreeWayTieout` cruzando cuentas, CFDIs, pólizas `'ALL'` y reporte DIOT), `DashboardAddAutomationSection`, `DashboardTrendSection` y `DashboardRecentPolizasTable`.
  - Al hacer clic en los KPIs, `handleOpenLedgerByCode` resuelve la cuenta (`resolveLedgerAccountId`) y abre `AccountLedgerModal`.

### 4.2 Catálogo de Cuentas (`src/views/CatalogoCuentasView.tsx`, `src/views/catalogo/`)
- **Propósito**: Administración jerárquica del catálogo de cuentas alineado al SAT (niveles 1 a 4, rubros 100–800) con CRUD, saldos iniciales, importación/exportación masiva, navegación por teclado y reclasificación de cuentas.
- **Arquitectura interna**:
  - `useCatalogoManager` (`useCatalogoManager.ts`) consulta `accounts` y `periodLock` (periodo actual y periodo 1 `isJanLocked`), gestiona `saveAccountMutation` (con `buildCreateCatalogoAccountPayload` / `buildUpdateCatalogoAccountPayload`) y `deleteAccountMutation` (impide eliminar cuentas con saldo inicial distinto de cero, movimientos o subcuentas).
  - Hooks auxiliares: `useCatalogoFilters`, `useCatalogoKeyboardNavigation`, `useCatalogoColumns`, `useCatalogoReplaceEligibility` (`useCatalogoReplaceGuard.ts`).
  - Componentes: `CatalogoHeaderBar`, `CatalogoFilterBar` (filtros por tipo, afectables, saldo activo, con movimientos, saldos en rojo, expandir/contraer árbol), `CatalogoKeyboardShortcutsBar`, `CatalogoTable`, `AccountEditorModal` (con `SatGroupCodePicker` y `AccountEditorHeader`), `CatalogoCsvImportPreviewModal` y `ReclassifyAccountModal`.
  - **Jerarquía e Importación**: `suggestNextCodeForParent` (`catalogoHierarchy.ts`) sugiere el siguiente código hasta `SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL` (4), marcando `isAffectable = true` desde nivel 3. Los parsers (`catalogoCsvIo.ts`, `catalogoMigrationParsers.ts`, `catalogoAnexo24XmlParser.ts`, `catalogoCsvExport.ts`) soportan CSV, TXT de CONTPAQi y XML de Anexo 24 (Catálogo y Balanza con selector `SaldoIni`/`SaldoFin`), además de reemplazo de catálogo base cuando `canReplaceBaseCatalog` es verdadero (sin pólizas). `ReclassifyAccountModal` mueve movimientos entre cuentas afectables verificando candados en los 13 periodos.

### 4.3 Pólizas Contables (`src/views/PolizasView.tsx`, `src/views/polizas/`)
- **Propósito**: Captura, edición, duplicación, reversión, eliminación, importación, impresión y filtrado de pólizas (`DIARIO`, `INGRESO`, `EGRESO`, etc.) garantizando partida doble exacta, vinculación multi-CFDI, segmentos de negocio y cierre anual.
- **Arquitectura interna**:
  - `usePolizasManager` (`usePolizasManager.ts`) coordina parámetros URL (`parsePolizasUrlSearch`), filtros (`usePolizasSearchFilters`), consultas (`usePolizasDataQueries` para pólizas `CURRENT`/`YTD`/rango, cuentas, CFDIs, candados `periodLock`/`period13Lock`/`periodLocksMap`, segmentos y plantillas), manejo de renglones en centavos (`useDraftPolizaMovements` con `toCents`/`fromCents`/`sumCents`, `autoBalanceDifference`, `applyBalanceToRow`, helper de IVA 16% y soporte USD/TC), mutaciones (`usePolizasMutations`: `savePolizaMutation`, `deletePolizaMutation`, `reversePolizaMutation` vía `buildInversePolizaDraft`, `closeYearMutation`, `createPedimentoMutation`, `savePolizaTemplateMutation`) y atajos (`usePolizasKeyboardShortcuts`, `Alt+N`).
  - Componentes: `PolizasFilterBar` (`PolizasHeaderActions`, `PolizasAdvancedFilterRow`, `PolizasTotalsBar`, `PolizasToolsMenuItems`), `PolizaCardItem` (`PolizaCardActions`, `PolizaCardMovementsTable`), `PolizaEditorModal` (`PolizaEditorHeader`, `PolizaEditorTitleBar`, `PolizaEditorFooter`, `PolizaEditorConfirmBanners`, `PolizaMovementsTable`, `PolizaMovementRow`, `PolizaMovementAmountCells`, `PolizaMovementBankFields`, `PolizaMultiCfdiBar`).
  - Modales especializados: `PolizaImportModal` (importación por lotes validando candado por periodo), `PolizaTemplatesModal`, `PedimentoEditorModal` (pedimentos aduanales) y `AsambleaTraspasoModal` (traspaso de resultado del ejercicio P01–P04 y reserva legal del 5% vía `analyzeAsambleaTraspaso`).
  - Al seleccionar un CFDI pendiente en el editor, `buildPlanDraftsFromCfdi` prellena tipo, fecha, concepto y movimientos sugeridos; `polizaDirtyCheck.ts` rastrea cambios sin guardar y todas las mutaciones validan `isReadOnlyClient` y `isPolizaPeriodLockedForScope`.

### 4.4 Reportes Financieros, Anexo 24, Declaración Anual y Dossier (`src/views/ReportesView.tsx`, `src/views/reportes/`)
- **Propósito**: Centro unificado de reportes con 8 pestañas (`BALANZA`, `RESULTADOS`, `BALANCE`, `AUXILIARES`, `FLUJOS_CAPITAL`, `ANUAL`, `ANEXO24`, `ENTREGABLES`), filtradas para clientes de solo lectura (`PARTNER_ALLOWED_REPORT_TABS`).
- **Arquitectura interna**: `useReportesManager` (`useReportesManager.ts`) sincroniza la pestaña activa con la URL (`?tab=`, `?dossier=`), obtiene `apiClient.getReports` (`trialBalance`, `incomeStatement`, `balanceSheet`, `totals`, `closingMovementsByAccountId`) y `periodLock`, y carga bajo demanda los datos específicos de cada pestaña:
  - `BalanzaTab`: Tabla virtualizada y ordenable (`@tanstack/react-table` + `@tanstack/react-virtual`), filtros por nivel/saldos en cero y por segmento (`ronda11Client.getSegmentFinancialStatements`), alertas de CFDIs cancelados con póliza viva (`detectCancelledCfdisWithLivePoliza`) y exportación XLSX/CSV.
  - `EstadoResultadosTab` (+ `EstadoResultados12ColView`): Vista de 7 columnas (análisis vertical y variación mensual) o desglose mensual de 12 columnas (`computeMonthlyIncomeStatement12Col`), con filtro por segmento.
  - `BalanceGeneralTab`: Balance clasificado bajo NIF B-6 (Activo Circulante/No Circulante, Pasivo CP/LP, Capital Contribuido/Ganado), verificación de cuadre (`isBalanced`) y porcentajes verticales.
  - `AuxiliaresDiarioTab`: Diario General y Auxiliar por rango de cuentas/periodos/fechas con exportación XLSX e impresión.
  - `FlujosCapitalTab`: Estado de Flujos de Efectivo (NIF B-2), Estado de Cambios en el Capital Contable (NIF B-4) y comparativo interanual vía `computeExtendedFinancialStatements` (apoyado en el reporte P13 del ejercicio anterior).
  - `Anexo24Tab` (+ `Anexo24OptionsBar`): Genera XMLs SAT Anexo 24 v1.3 (`balanza` BN/BC, `catalogo` CT, `polizas` PL, `auxiliar_folios` XF, `auxiliar_cuentas` XC) vía `apiClient.getSatXml`, valida en cliente contra XSD (`validateAnexo24XmlXsd`) bloqueando descargas inválidas y empaqueta archivos `.zip` (`buildSatAnexo24Zip`).
  - `DeclaracionAnualTab` (y tarjetas/papeles `DeclaracionAnual*`): Carga y guarda insumos anuales (`annualTaxClient.getAnnualTaxSummary`, `saveAnnualTaxInputs`) para `PM_GENERAL`, `PM_RESICO`, `PF_ART152` y `PF_RESICO`; calcula ajuste anual por inflación (INPC), conciliación contable-fiscal, ISR, resumen DyP y pérdidas fiscales (`DeclaracionAnualLossesCard`), con alerta de cambios sin guardar (`onDirtyChange` -> `InlineConfirm`) y exportación `.xlsx` (`exportDeclaracionAnualXlsx`).
  - `DossierEntregablesTab`: Resumen ejecutivo de cierre (Balanza, Resultados, Balance, fecha límite Día 17) con acceso directo al centro de entregables (`openDeliverables`).

### 4.5 Bóveda ADD y CFDI (`src/views/AddCfdiView.tsx`, `src/views/cfdi/`)
- **Propósito**: Bóveda Digital Fiscal (ADD) para ingesta de XML CFDI 4.0, descarga masiva SAT vía SOAP, validación de vigencia ante el SAT y listas negras EFOS 69-B, y generación automatizada de pólizas.
- **Arquitectura interna**:
  - `useAddCfdiManager` coordina consultas (`['cfdis']`, `['accounts']`, `['period-lock']`), carga masiva XML/ZIP, exportación CSV/ZIP (`exportCfdisCsv`/`exportCfdisZip`) y sincronización EFOS (`useCloud69BSync`).
  - `useAddCfdiMutations` encapsula mutaciones bloqueadas con `useSubmitLock` (`uploadXmlMutation`, `autoPolizaMutation`, `deleteCfdiMutation`, `batchContabilizarMutation`, `batchDeleteMutation`, `verifySatMutation`, `verifySatBatchMutation`).
  - `useCfdiFilters`, `useCfdiSelection` y `useCfdiContabilizarRules` (consulta `['accounting-rules']`, `['third-parties']` y CFDIs para `relatedOverrides` en REP `P` o Notas de Crédito `E`, resolviendo reglas con `resolveMatchingAccountingRule` y previsualizando pólizas con `buildAutoPolizaPlan`).
  - `sat-soap/useSatSoapFielManager`: Gestiona credenciales `.cer`/`.key` (`['fiel-status']`), solicitudes SOAP (`['sat-requests']` con polling cada 30s mientras estén en `ACEPTADA` o `EN_PROCESO`) y verificación de descargas pendientes.
  - Componentes: `CfdiDropzoneBar`, `CfdiAlertsBanners` (reversión de pólizas de CFDIs cancelados vía `reverseCancelledCfdiPolizas`, alertas de tipo de cambio inválido), `CfdiFilterBar`, `CfdiBatchActionBar`, `CfdiTable`, `CfdiContabilizarModal` (`CfdiPolizaPreviewTable`, `CfdiRuleLearningBar`, `CfdiEfosBanner`), `CfdiSimulatorModal`, `CfdiXmlViewerModal`, `SatMetadataReconcileModal`, `sat-soap/SatSoapFielPanel` y `preview/CfdiInvoicePreviewModal` (`CfdiFacturaTab`, `CfdiPolizaTab`, `CfdiXmlTab`, `CfdiComplementoPanels`, `CfdiFacturaStampFooter`).

### 4.6 Fiscal, Tesorería y Bancos (`src/views/DiotBancosView.tsx`, `src/views/fiscal-bancos/`)
- **Propósito**: Módulo de 8 pestañas (`FiscalBancosTabBar`) para conciliación bancaria, declaraciones fiscales, activos fijos, cartera, nómina y costo de ventas. En portal de clientes (`isPartnerPortal`) solo habilita `CXC_CXP` y `PAPEL_DIA_17`.
- **Pestañas y Componentes**:
  - `CONCILIACION`: `useBancosTabState` + `ConciliacionBancosTab` (`BankStatementTable`, `BankBookMovementsTable`, `ConciliacionArithmeticCard`, `BankPdfImportModal`, `BankLinePolizaModal`). Filtra cuentas bancarias afectables `102*`, importa estados de cuenta CSV/PDF, ejecuta `autoMatchBankReconciliation` y crea pólizas desde movimientos bancarios.
  - `DIOT`: `useDiotTabState` + `DiotDeclaracionTab` (`DiotSuppliersTable`, `DiotStatusBanners`). Exporta archivo batch `.txt` para el SAT y `.csv`.
  - `PADRON_RFC`: `usePadronProveedores` + `PadronProveedoresTab` (`PadronProveedoresForm`, `PadronProveedoresTable`, `Importar69BModal`). Valida RFC (`validateRfcModulo11`), cruza EFOS 69-B (`checkRfc69BStatus`) y configura cuentas por defecto y clasificación DIOT.
  - `ACTIVOS_FIJOS`: `useActivosFijos` + `ActivosFijosTab` (`ActivosFijosForm`, `ActivosFijosTable`, `ActivosFijosBajaModal`, `InpcCatalogModal`, `ActivosFijosExport`). Calcula depreciación contable/fiscal estándar y RESICO PM con INPC (`sat-inpc-catalog`).
  - `PAPEL_DIA_17`: `usePapelDia17` + `PapelDia17Tab` (`PapelDia17Cards`, `PapelDia17ParamsForm`, `PapelDia17SummaryBar`, `PapelDia17DypDrawer`, `ResicoCashBasisBanner`). Administra parámetros provisionales de ISR/IVA, detecta pólizas de provisión de impuestos y fluctuación cambiaria, y genera papeles de trabajo DyP.
  - `CXC_CXP`: `CxcCxpTab` (`CxcCxpHeaderBuckets`, `CxcCxpTable`, `CxcCxpStatementView`, `CxcCxpAmarreCard`, `CxcCxpExport`). Antigüedad de saldos con corte al periodo, amarre contra balanza y sugerencia de cobros/pagos bancarios.
  - `NOMINA_IMSS`: `NominaImssTab` + `useNominaPayrollSettings` (`NominaKpiAmarreSection`, `NominaSuaIsnFormGrid`, `NominaProvisionPreviewTable`, `NominaReceiptsTable`). Calcula amarre de nómina y provisiones SUA/ISN (`payroll-summary.engine`).
  - `INVENTARIO_COSTO`: `useInventarioCosto` + `InventarioCostoTab` (`InventarioCostoPolizaPreview`). Calcula costo de ventas (`ANALITICO`/perpetuo) vía `inventoryClient` y genera pólizas `COSTO_VENTAS`.

### 4.7 Ajustes y Configuración (`src/views/AjustesView.tsx`, `src/views/ajustes/`)
- **Propósito**: Configuración de empresa y despacho en 7 pestañas (`directorio`, `empresa`, `efirma`, `fiscal`, `respaldos`, `atajos`, `equipo`), con protección de cambios sin guardar en `empresa` y `fiscal`.
- **Arquitectura interna**: `useAjustesState` sincroniza la pestaña en URL, resuelve banderas RBAC (`canEditFiscalConfig`, `canDeleteOrRestore`, `canWriteAccounts`), valida RFC Módulo 11 y CP, y ejecuta `updateCompanyMutation` / `deleteCompanyMutation`:
  - `directorio`: `AjustesDirectorioTab`, `AjustesDirectorioCompanyCard`, `DespachoMonitorPanel` (semáforo multi-empresa), `ConfirmDeleteCompanyModal`.
  - `empresa`: `AjustesEmpresaTab`, `AjustesEmpresaComplianceCards`, `AccountingRulesCard` (`AccountingRuleRow`), `BusinessSegmentsCard`.
  - `efirma`: `useAjustesEfirma` + `AjustesEfirmaTab` (`AjustesEfirmaStatusCard`, `AjustesSoapHistoryCard`).
  - `fiscal`: `useAjustesFiscalParams` + `AjustesFiscalTab` (sincroniza `['fiscal-workpaper']` y borradores de PTU/retenciones mediante `useSyncExternalStore`).
  - `respaldos`: `useAjustesBackups` + `AjustesRespaldosTab` (`AjustesRespaldosMetricsCard`) para exportar/restaurar `CompanyBackupBundle` en JSON e importar catálogo CSV.
  - `atajos`: `AjustesAtajosTab`.
  - `equipo`: `AjustesEquipoTab` (`AjustesEquipoMemberRow`, `AjustesBitacoraCard`) conectado a `workspaceRbacClient` para invitaciones, roles, alcances por empresa y bitácora de auditoría (`['workspace-members']`, `['company-audit-logs']`).

### 4.8 Consola SuperAdmin (`src/views/SuperAdminView.tsx`, `src/views/admin/`)
- **Propósito**: Consola administrativa de plataforma protegida por `hasAdminAccess` y `platformRole` (`SUPERADMIN`, `BILLING_OPS`, soporte solo lectura), con atajo `/` para enfocar búsquedas.
- **Arquitectura interna**: `useSuperAdminManager` (sincronización `?tab=`/`?q=` y paginación), `useSuperAdminQueries` (`admin-metrics`, `admin-users-paginated`, `admin-companies-paginated`, `admin-audit-logs-paginated`, `admin-sat-health`, `admin-alerts` con `keepPreviousData`) y `useSuperAdminMutations` (`updateUserStatusMutation`, `updateUserRoleMutation`, `deleteCompanyMutation`, `scanAlertsMutation`, `updateAlertStatusMutation`).
- **Pestañas**: `SuperAdminMetricsCards`, `SuperAdminUsersTab` (`AdminUserRowActions`, `AdminUserQuotaModal`, `AdminUsersMobileList`), `SuperAdminCompaniesTab` (`AdminCompaniesFilterBar`, `SuperAdminCompanyDrawer`, `AdminCompanySupportBar`, `AdminCompanyDeleteZone`, `AdminCompaniesMobileList`), `SuperAdminAdsTab` (`AdminAdsAttributionTable`), `SuperAdminSatHealthTab` (`AdminSatFielTable`, `AdminSatRequestsTable`, `SuperAdminAlertsPanel`), `SuperAdminBroadcastTab` (`AdminActiveBroadcastCard`) y `SuperAdminAuditTab` (`AdminAuditMobileList`), más componentes compartidos (`AdminPaginationBar`, `AdminSearchInput`, `AdminCsvExport`).

### 4.9 Landing Page (`src/views/LandingPageView.tsx`, `src/views/landing/`)
- **Propósito**: Página pública de captación y conversión con acceso a `AuthModal` (registro/login y Google OAuth) y demo invitado en 1 clic (`startGuestDemo()` -> navegación a `/`), instrumentada con `trackAnalyticsEvent`.
- **Estructura**: `LandingNavbar` -> `LandingHeroSection` (incrusta `LandingInteractivePreview` con 4 pestañas interactivas: `polizas`, `boveda`, `balanza`, `fiscal`) -> `LandingComparisonSection` (CONTPAQi vs LibrePaq Pro) -> `LandingRoiCalculator` (calculadora interactiva de ROI por RFCs/usuarios) -> `LandingFeaturesSection` -> `LandingPricingSection` -> `LandingFaqSection` -> `LandingCtaSection` y `LandingFooterSection`.

---

## 5. Capa de Servidor, APIs y Base de Datos

### 5.1 Servidor Local Hono + SQLite (`src/server/`)

- **Base de Datos y Esquema**: `src/server/connection.ts` abre `data/libre-contpaq.sqlite` (o `LIBREPAQ_DB_PATH`) con `WAL`, `busy_timeout = 5000` y `foreign_keys = ON`. `initDatabase()` (`src/server/schema.ts`) ejecuta `ensureBaseTables(db)` (`db-ddl.ts` + `db-ddl-ronda11.ts`), aplica migraciones incrementales de columnas, siembra datos iniciales (`seedInitialDataOnDb` en `seed-data.ts` y `src/server/seeds/`: `accounts-seeder.ts`, `initial-cfdis.seed.ts`, `initial-polizas.seed.ts`, `production-upgrades.seed.ts`) y ejecuta `ensureExtendedFiscalSeedsForCompany()`. `src/server/db.ts` expone la fachada unificada de repositorios.
- **Autenticación y Middleware Multi-Tenant (`src/server/auth-actor.ts`, `src/server/api.ts`)**:
  - `resolveRequestActorAsync` valida JWT Bearer HS256 (`SUPABASE_JWT_SECRET` o fallback contra `/auth/v1/user` de Supabase); en `NODE_ENV=development|test` sin secreto admite cabeceras `X-User-Id`/`X-User-Email`.
  - El middleware global `api.use('*', ...)` bloquea cuentas en `admin_user_overrides` (`SUSPENDIDO`), impide escrituras a `SUPPORT_READONLY`, resuelve `targetCompanyId` y valida membresía/permisos de escritura vía `getEffectiveCompanyRoleRepo()`. Las rutas `/api/admin/*` aplican su propia autorización en `admin.routes.ts`.

#### Routers API (`src/server/routes/`, montados en `src/server/api.ts` bajo `/api`)

| Router | Endpoints Principales |
| :--- | :--- |
| `companies.routes.ts` | `GET/POST/PUT/DELETE /companies`, `PATCH /companies/:id/period`, `GET /companies/:id/backup`, `POST /companies/restore` |
| `dashboard.routes.ts` | `GET /dashboard` |
| `accounts.routes.ts` | `GET/POST/PUT/DELETE /accounts`, `GET /accounts/:id/ledger`, `POST /accounts/batch-import` |
| `polizas.routes.ts` | `GET/POST/PUT/DELETE /polizas`, `POST /polizas/close-year`, `POST /polizas/reclassify-account`, CRUD `/poliza-templates`, CRUD `/business-segments`, `GET /reports/by-segment` |
| `cfdi.routes.ts` | `GET /cfdis`, `POST /cfdis/upload`, `POST /cfdis/batch-upload`, `POST /cfdis/batch-auto-poliza`, `POST /cfdis/:id/auto-poliza`, `DELETE /cfdis/:id`, `GET /cfdis/:id/xml`, `POST /cfdis/:id/verify-sat`, `POST /companies/:companyId/cfdis/verify-sat-batch`, `POST /cfdis/unlink-reversed` |
| `reports.routes.ts` | `GET /reports`, `GET /sat-xml`, `GET /diot` |
| `bank.routes.ts` | `GET /bank-reconciliation`, `POST /bank-reconciliation/lines`, `POST /bank-reconciliation/auto-match`, `POST /bank-reconciliation/:lineId/create-poliza`, unmatch/delete |
| `bank-n1.routes.ts` | `GET/POST /companies/:companyId/bank-reconciliation/n-to-1`, `POST .../n-to-m`, `POST .../import-pdf-lines`, `POST .../extract-pdf` |
| `sat.routes.ts` | `GET/POST /sat/fiel`, `POST /sat/fiel/generate-test`, `GET /sat/requests`, `POST /sat/soap-download`, `POST /sat/69b-batch`, `POST /sat/verify-pending` |
| `fiscal.routes.ts` y `fiscal-params-tp.routes.ts` | `GET/POST /period-locks`, `GET/POST/PUT/DELETE /fixed-assets`, `POST /fixed-assets/:id/baja`, `POST /fixed-assets/depreciation-poliza`, `GET /fiscal-workpaper`, `POST /fiscal-workpaper/provision-poliza`, `POST /fiscal-workpaper/exchange-poliza`, `GET /companies/:companyId/cxc-cxp`, `GET/PUT/DELETE /custom-inpc`, `GET/POST/DELETE /third-parties`, `GET/PUT /fiscal-workpaper/parameters` |
| `annual-tax.routes.ts` | `GET/POST /companies/:companyId/annual-tax`, `GET/POST/DELETE /companies/:companyId/annual-tax/losses` |
| `inventory.routes.ts` | `GET/POST /companies/:companyId/inventory-cost` |
| `accounting-rules.routes.ts` | `GET/POST/DELETE /companies/:companyId/accounting-rules` |
| `workspace-members.routes.ts` | `/workspaces/:workspaceId/members*`, `/workspaces/invites/accept`, `GET /companies/:companyId/effective-role`, `GET/POST /companies/:companyId/audit-logs` |
| `admin.routes.ts` | `/admin/*` (métricas, empresas, usuarios, salud SAT, broadcasts, audit-logs, cuotas de workspace, alertas) |

#### Repositorios SQLite (`src/server/repositories/`)

- **Contabilidad**: `companies.repo.ts`, `accounts.repo.ts`, `accounts-catalog-replace.ts`, `account-ledger.repo.ts`, `trial-balance.repo.ts`, `polizas.repo.ts`, `polizas-write.repo.ts`, `polizas-closing.repo.ts`, `polizas-reclassify.repo.ts`, `polizas-asset-links.repo.ts`, `accounting-rules.repo.ts`, `ronda11.repo.ts`.
- **CFDI y SAT**: `cfdi.repo.ts`, `cfdi-batch.repo.ts`, `cfdi-unlink.repo.ts`, `cfdi-repo-helpers.ts`, `fiel-credentials.repo.ts`, `sat-soap-download.service.ts` (`src/server/sat-soap.ts`, `sat-soap-envelopes.ts`), `sat-69b.repo.ts`.
- **Bancos**: `bank.repo.ts`, `bank-poliza.repo.ts`, `bank-n1.repo.ts`, `bank-reconciliation-helpers.ts`.
- **Fiscal y Respaldos**: `period-locks.repo.ts`, `third-parties.repo.ts`, `fiscal.repo.ts`, `fiscal-ytd113.repo.ts`, `fixed-assets.repo.ts`, `fixed-assets-history.repo.ts`, `fixed-assets-inpc.repo.ts`, `tax-provision.repo.ts`, `annual-tax.repo.ts`, `inventory.repo.ts`, `backup-restore*.repo.ts`.
- **Gobernanza y Admin**: `workspace-members.repo.ts`, `admin.repo.ts`, `admin-enterprise.repo.ts`, `admin-ops.repo.ts`, `admin-alerts.repo.ts`, `admin-directory.repo.ts`, `admin-governance.repo.ts`.

### 5.2 Supabase: PostgreSQL, RLS, RPCs y Edge Functions (`src/lib/supabase/`, `supabase/`)

- **Cliente Cloud (`src/lib/supabase.ts`, `src/lib/supabase/supabase-client-facade.ts`)**: Inicializa `@supabase/supabase-js` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`), conecta `setCsfEdgeFunctionInvoker` y exporta `supabaseCloudApi` ensamblado a partir de ~45 módulos especializados (`supabase-companies-accounts.ts`, `supabase-polizas.ts`, `supabase-cfdi*.ts`, `supabase-bank*.ts`, `supabase-fiscal-*.ts`, `supabase-admin*.ts`, `supabase-backup-restore.ts`, etc.).
- **Esquema y Migraciones (`supabase/migrations/`)**: 41 migraciones SQL (desde `20261022000000_init_librepaq.sql` hasta `20261209000001_ronda32_security_definer_search_path.sql`). Tablas principales:
  - Contabilidad y CFDI: `companies`, `accounts`, `cfdi_documents`, `polizas`, `poliza_movements`, `poliza_cfdis`, `accounting_rules`, `business_segments`, `poliza_templates`.
  - Bancos y Fiscal: `bank_statement_lines`, `bank_statement_matches`, `bank_reconciliation_closures`, `fiel_credentials`, `sat_download_requests`, `sat_efos_69b`, `period_locks`, `third_parties`, `fixed_assets`, `fixed_asset_depreciation_entries`, `tax_parameters`, `payroll_period_settings`, `annual_tax_snapshots`, `fiscal_loss_carryforwards`, `inventory_periods`, `custom_inpc_entries`.
  - Gobernanza y Plataforma: `workspace_members`, `company_member_access`, `company_audit_logs`, `despacho_deliverable_branding`, `platform_broadcasts`, `admin_audit_logs`, `workspace_quotas`, `platform_alerts`.
- **Seguridad RLS, Triggers y RPCs Atómicos**:
  - Funciones RLS de aislamiento multi-tenant: `is_workspace_socio`, `has_company_role`, `has_only_readonly_memberships`, `is_platform_superadmin`, `get_platform_role`.
  - Triggers de integridad contable: `enforce_period_lock`, `enforce_same_company_integrity`, `enforce_poliza_balanced`.
  - RPCs `SECURITY DEFINER`: `upsert_poliza_atomic`, `delete_poliza_atomic`, `restore_company_backup_atomic`, `delete_company_cascade`, `apply_bank_nm_matches_atomic`, `unmatch_bank_group_atomic`, `unlink_reversed_cancelled_cfdis_atomic`, `replace_company_catalog_atomic`, `get_despacho_monitor_summary`, `admin_*`.
- **Edge Functions (`supabase/functions/`)**:
  1. `sat-soap-sync`: Descarga masiva SAT v1.5 (almacenamiento de FIEL, `SolicitaDescarga`, `VerificaDescarga`, parseo XML).
  2. `sat-status-verify`: Verificación de vigencia CFDI 4.0 ante `ConsultaCFDIService.svc` y cruce/carga EFOS 69-B.
  3. `extract-csf`: Extracción de Constancia de Situación Fiscal (PDF/imagen) mediante Gemini (`GEMINI_API_KEY`).
  4. `extract-bank-statement`: Extracción de movimientos bancarios desde PDF mediante Gemini 2.5 Flash.
  5. `workspace-invites`: Gestión RBAC multiusuario (`SOCIO`, `CONTADOR`, `AUXILIAR`, `CLIENTE_LECTURA`) y bitácora con enmascaramiento de correos.
  6. `admin-ops`: Operaciones privilegiadas de SuperAdmin con auditoría.
  7. `admin-health-monitor`: Escaneo de salud de plataforma (`admin_run_health_scan`) vía cron (`x-cron-secret`) o ejecución manual.
