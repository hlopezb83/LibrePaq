# Auditoría Integral y Dictamen Comparativo: LibrePaq Pro ERP vs. CONTPAQi Contabilidad

> **Alcance y Metodología:** Auditoría estática de código realizada sobre `c:\Repos\LibrePaq` (verificando motores en `src/shared/engine/`, vistas en `src/views/`, componentes en `src/components/`, clientes en `src/lib/`, servidor en `src/server/` y esquema/Edge Functions en `supabase/`). Los flujos de interfaz y cloud no ejecutados en navegador se marcan como **`No verificado en vivo (análisis de código)`**.

---

## 1. Resumen Ejecutivo y Veredicto Global

LibrePaq Pro ERP presenta una base arquitectónica y fiscal sólida: aritmética contable en centavos enteros (`toCents` / `fromCents` / `sumCents`), aislamiento multi-tenant con RLS y RPCs atómicos en PostgreSQL, validación de candados de periodo en SQLite y Postgres, cobertura fiscal SAT amplia (CFDI 4.0, SOAP v1.5, EFOS 69-B, DIOT A-29 multi-tasa, Anexo 24 v1.3 validado contra XSD oficiales, Día 17, Declaración Anual y amarre 3 vías) y captura rápida por teclado en pólizas.

### Hallazgos Críticos y Nivel de Madurez
* **Cero hallazgos `P0` (bloqueantes de corrupción contable o fuga multi-tenant).**
* **Hallazgos `P1` relevantes (9 en total entre técnica, workflow y UX)**:
  * **Paridad Demo vs. Cloud (`P1`)**: Fugas en `isGuestDemoMode()` dentro de `supabase-custom-inpc.ts` y `supabase-ronda11.ts` que pueden disparar llamadas reales a Supabase en modo Demo.
  * **Fricciones de cierre y tesorería (`P1`)**: Contabilización CFDI en lote sin selector de segmento ni vista previa (`CfdiBatchActionBar`), tablero que audita solo una cuenta bancaria `102*` (`primaryBankAccountId`), importación CSV bancaria sin mapeador interactivo cuando falla el lector PDF IA, desconexión de pérdidas/pagos entre Día 17 y Declaración Anual, y ausencia de descarga unificada `.zip`/`.xlsx` en el Dossier de Entregables.
  * **Ergonomía de captura (`P1`)**: Auto-commit accidental de la primera cuenta al tabular en `AccountPickerCombobox`, falta de foco inicial automático en `PolizaEditorModal` al abrir con `Alt+N`, y ausencia de guardia `beforeunload` ante recarga/cierre accidental con formularios sin guardar.
* **Madurez Global por Perfil**:
  * **PyME / Persona Física:** **`LISTO PARA SUSTITUIR`** a CONTPAQi Contabilidad.
  * **Despacho Pequeño-Mediano (5–50 RFCs):** **`LISTO CON RESERVAS MENORES`** (requiere facilitar migración histórica desde CONTPAQi y respaldos programados del despacho).
  * **Despacho Grande / Corporativo (50+ RFCs):** **`NO LISTO AÚN (BRECHAS BLOQUEANTES)`** (falta Hoja Electrónica / conector Excel en vivo, reportes a la medida y flujo formal de aprobación jerárquica de pólizas).

---

## 2. Bugs Técnicos, Integridad Contable y Seguridad

*(Estado: `No verificado en vivo (análisis de código)` en los flujos Cloud/UI no cubiertos por `bun test`.)*

### Fortalezas Verificadas
* **Partida doble y cierre anual P13**: `src/shared/engine/invariants-and-math.ts` (L32–100) centraliza aritmética en centavos enteros y `validateDoubleEntryMovements`; `src/shared/engine/bank-and-closing.engine.ts` (`buildYearCloseMovements`, L118–185) y `src/server/repositories/polizas-closing.repo.ts` (L18–65) preservan pólizas manuales en Periodo 13 (`origin = 'CIERRE_ANUAL'` únicamente) y validan `assertPeriodOpen(..., 13)`.
* **Candados de periodo**: Todos los repositorios de escritura en `src/server/repositories/` invocan `assertPeriodOpen(...)`, y en PostgreSQL `enforce_period_lock()` (`supabase/migrations/20261208000001_ronda30_rpc_rbac_and_locks.sql:519`) protege vía triggers `polizas`, `poliza_movements`, `poliza_cfdis`, `cfdi_documents`, `inventory_periods`, `tax_parameters`, `payroll_period_settings`, `annual_tax_snapshots` y `fixed_asset_depreciation_entries`.
* **Multi-empresa, caché y RBAC**: `src/context/AuthContext.tsx` (L96, L140, L216, L289–295) limpia `sessionStorage` y ejecuta `queryClient.cancelQueries()` + `queryClient.clear()` al cambiar de usuario/logout; `src/context/CompanyContext.tsx` (L251, L272–275, L302–306) invalida queries por empresa, aplica `setClientReadOnlyMode(isReadOnlyClient)` y evita que `AUXILIAR` persista el periodo global en BD; `src/server/routes/*.ts` aplica `assertRouteCompanyAccess`.

### Hallazgos Detectados

| Sev. | Hallazgo | Ubicación | Impacto | Fix Sugerido |
| :--- | :--- | :--- | :--- | :--- |
| **`P1`** | **Fuga de `isGuestDemoMode()` en `supabase-custom-inpc.ts`** | `src/lib/supabase/supabase-custom-inpc.ts:15-105`, `ActivosFijosBajaModal.tsx:8` | `ActivosFijosBajaModal` importa `listCustomInpcEntries` directo; en producción (`shouldUseCloudInpc() === true`) llama a `supabase.from('custom_inpc_entries')` aun en modo Demo, causando errores de red/RLS. | Agregar guarda `if (isGuestDemoMode())` en los 3 métodos leyendo/persistiendo contra `getGuestDemoState().customInpcEntries` o enrutar vía `apiClient`. |
| **`P1`** | **Guardas incompletas de `isGuestDemoMode()` en `supabase-ronda11.ts`** | `src/lib/supabase/supabase-ronda11.ts:89-318`, `supabase-ronda11-helpers.ts:7-42`, `CompanyContext.tsx:258` | `listPolizaTemplates` y `listBusinessSegments` validan Demo, pero `create/update/deletePolizaTemplate`, `create/update/deleteBusinessSegment`, `getSegmentFinancialStatements` y `resolveClientDespachoNameWithClient` disparan llamadas a Supabase/API local en Demo. | Añadir guardas `isGuestDemoMode()` en `ronda11Client` y retornar `null` temprano en `resolveClientDespachoNameWithClient`. |
| **`P2`** | **Sin triggers `enforce_period_lock` directos sobre tablas bancarias en Postgres** | `supabase/migrations/` (`bank_statement_matches`, `bank_reconciliation_closures`) | Aunque `supabase-bank-n1.ts` (`assertSupabasePeriodOpen`) y los RPCs `apply_bank_nm_matches_atomic` / `unmatch_bank_group_atomic` validan candados, una escritura directa por PostgREST no dispararía `trg_enforce_period_lock_*`. | Agregar triggers `BEFORE INSERT OR UPDATE OR DELETE` con `enforce_period_lock()` sobre ambas tablas en la siguiente migración. |
| **`P2`** | **`upsert69BBatchToCloud` sin guarda `isGuestDemoMode()`** | `src/lib/supabase/supabase-cxc-sat.ts:135-170`, `Importar69BModal.tsx:21` | `checkRfcsAgainstCloud69B` (L76) valida Demo, pero `upsert69BBatchToCloud` invoca la Edge Function `sat-status-verify` si `isSupabaseConfigured` es `true`. | Bloquear con mensaje amigable o persistir en memoria cuando `isGuestDemoMode()` sea `true`. |
| **`P3`** | **Multiplicación float previa a `Math.round` en auxiliares fiscales** | `annual-tax-assets.helper.ts:148`, `auto-poliza-credit-note-fx.ts:31`, `auto-poliza-related.ts:166` | Se multiplica `baseCents * factor` en float antes de redondear (diferencia máxima de 1 centavo; `validateDoubleEntryMovements` cuadra las pólizas). | Estandarizar y documentar redondeo bancario/fiscal uniforme. |
| **`P3`** | **`ENTITY_TABLE_PREFIXES` no cubre rutas `:id` secundarias en middleware global** | `src/server/api.ts:32-38` | `DELETE /third-parties/:id`, `PUT/DELETE /poliza-templates/:id` y `PUT/DELETE /business-segments/:id` delegan la validación a `assertRouteCompanyAccess` del handler en lugar del middleware global. | Incluir los prefijos en `ENTITY_TABLE_PREFIXES` para defensa en profundidad. |

---

## 3. Fricciones de Workflow End-to-End (Contador Público)

*(Simulación estática de ciclo mensual y cierre anual para PM Régimen General y RESICO; `No verificado en vivo (análisis de código)`.)*

### Etapa 1: Alta de empresa con CSF y migración de catálogo
* **[P2] Alta con `CUSTOM` + migración mid-year obliga doble flujo** (`src/components/onboarding/useCompanyOnboardingWizard.ts`, `WizardStep2Catalog.tsx`, `CatalogoCsvImportPreviewModal.tsx`): El wizard no permite importar CSV/TXT CONTPAQi/XML Anexo 24 en el Paso 2. Si el Paso 3 crea póliza de apertura (`createOpeningEntry`), `canReplaceBaseCatalog` se bloquea en `/cuentas` por existir pólizas. Además, `SaldoIni`/`SaldoFin` se cargan como apertura de Enero (`initialBalance`). *Solución:* Permitir importación de catálogo en `WizardStep2Catalog.tsx` y asistente de saldos iniciales al periodo de arranque.
* **[P2] Edición de saldo inicial bloqueada por candado de Enero** (`src/views/catalogo/useCatalogoManager.ts`, `AccountEditorModal.tsx`): Corregir un saldo inicial en periodo intermedio obliga a navegar a `/ajustes` para desbloquear P01, editar y volver a bloquear. *Solución:* Enlace directo al candado P01 o póliza de ajuste de apertura guiada.

### Etapa 2: Bóveda ADD, cancelados/EFOS 69-B y contabilización masiva
* **[P1] Contabilización en lote sin segmento de negocio ni vista previa** (`src/views/cfdi/CfdiBatchActionBar.tsx`, `useAddCfdiMutations.ts`): `CfdiContabilizarModal` (1 a 1) permite elegir `businessSegmentId`, `% deducible` y override de EFOS/NC, pero `CfdiBatchActionBar` (`PER_CFDI`, `BY_DAY`, `BY_RFC`, `BY_NOMINA`) ejecuta `batchAutoPolizaMutation` sin selector de segmento ni resumen previo, obligando a editar pólizas en `/polizas` cuando hay centros de costo. *Solución:* Selector opcional de `businessSegmentId` y modal breve de resumen/reglas faltantes antes del lote.
* **[P2] Terceros extranjeros (`XEXX010101000`) requieren coincidencia exacta de nombre** (`src/views/cfdi/useCfdiContabilizarRules.ts:90-99`): Variaciones mínimas en la razón social del XML impiden empatar `matchedThirdParty`, omitiendo regla y `TaxID` para Anexo 24 (`CompExt`). *Solución:* Matching normalizado/difuso o selector rápido de proveedor extranjero.
* **[P2] Alertas de CFDIs cancelados con póliza viva sin acción directa en Balanza/Tablero** (`src/views/reportes/BalanzaTab.tsx`, `DashboardTieoutCard.tsx`): Detectan el problema pero no ofrecen botón para generar póliza inversa ahí mismo. *Solución:* Acción directa que invoque `reverseCancelledCfdiPoliza` o abra la póliza vinculada.

### Etapa 3: Pólizas manuales, plantillas, segmentos y consulta de auxiliar
* **[P2] Sin asignación masiva de segmento en póliza multi-partida** (`src/views/polizas/PolizaEditorModal.tsx`, `PolizaMovementRow.tsx`): `businessSegmentId` se asigna renglón por renglón. *Solución:* Botón "Aplicar segmento a todas las partidas".
* **[P2] Reclasificación de cuentas aislada en `/cuentas`** (`src/views/catalogo/ReclassifyAccountModal.tsx` vs. `PolizasView.tsx`): No es accesible desde el menú `Herramientas` de `/polizas`. *Solución:* Exponer `ReclassifyAccountModal` en `PolizasView`.
* **[P3] Pérdida de contexto al navegar Reportes → Auxiliar → Póliza** (`src/components/account-ledger/AccountLedgerModal.tsx`, `AuxiliaresDiarioTab.tsx`): Al volver de `/polizas` a `/reportes`, el estado local de `AuxiliaresDiarioTab` (`periodFrom`, `codeFrom`, `codeTo`, `mode`) y filtros de `BalanzaTab` se reinician. *Solución:* Persistir filtros en URL search params o permitir edición rápida sin salir de `/reportes`.

### Etapa 4: Bancos (CSV/PDF), conciliación 1:1 / N:1 / N:M y pólizas desde banco
* **[P1] Tablero audita solo la cuenta bancaria principal (`102-01-001`)** (`src/views/dashboard/useDashboardManager.ts:74-77`): `primaryBankAccountId` toma únicamente una cuenta `102*`, por lo que empresas con múltiples cuentas bancarias (MXN + USD) pueden mostrar "Conciliado 100%" en `DashboardAuditBar` / `DashboardClosingCycle` teniendo pendientes en otros bancos. *Solución:* Consolidar estado de conciliación sobre todas las cuentas `102*` afectables.
* **[P1] Importación bancaria CSV rígida cuando falla lector PDF IA** (`src/views/fiscal-bancos/useBancosTabState.ts`, `BankPdfImportModal.tsx`): Si falla `extract-bank-statement` (límite 7.5 MB o `AI_UNAVAILABLE`) o el banco entrega CSV con columnas propias (BBVA/Banamex/Santander), no hay mapeador interactivo de columnas, obligando a editar en Excel. *Solución:* Asistente ligero de mapeo de columnas CSV en `ConciliacionBancosTab`.
* **[P2] Traspasos entre cuentas propias (MXN ↔ USD) sin emparejamiento cruzado** (`src/views/fiscal-bancos/ConciliacionBancosTab.tsx`): La conciliación opera aislada por `effectiveBankId`. *Solución:* Flujo dedicado de traspaso entre cuentas `102*` ligando cargo y abono con una sola póliza.

### Etapa 5: DIOT A-29, Papel Día 17, Activos Fijos, Nómina y CxC/CxP
* **[P1] Desconexión entre pérdidas/parámetros de Día 17 y Declaración Anual** (`src/views/fiscal-bancos/usePapelDia17.ts` vs. `src/views/reportes/DeclaracionAnualTab.tsx`): `Dia17DraftParams` (`coefUtilidad`, `perdidasAmortizar`, `pagosPrevios`, `ivaSaldoFavor`) y `DeclaracionAnualLossesCard` / `DeclaracionAnualInputsCard` se capturan por separado, arriesgando captura doble y discrepancias. *Solución:* Sincronización automática de pérdidas disponibles y pagos provisionales acumulados.
* **[P2] Corrección de DIOT obliga a cambiar de pestaña** (`src/views/fiscal-bancos/DiotDeclaracionTab.tsx`, `PadronProveedoresTab.tsx`): `tipoTercero`/`tipoOperacion` no son editables inline desde `DiotSuppliersTable`. *Solución:* Edición rápida del tercero en drawer/modal desde la fila DIOT.
* **[P2] Nómina 1.2 vs. Provisión SUA/ISN en flujos separados** (`src/views/fiscal-bancos/NominaImssTab.tsx`, `CfdiBatchActionBar.tsx`): Sin checklist unificado del cierre mensual de nómina. *Solución:* Mostrar estatus de contabilización de CFDIs de nómina del periodo en `NominaImssTab`.

### Etapa 6: Reportes, Anexo 24 v1.3, Dossier y Cierre Anual P13
* **[P1] Dossier de Entregables sin descarga unificada en ZIP/Excel** (`src/views/reportes/DossierEntregablesTab.tsx`, `ExecutiveDeliverablePackageModal.tsx`): Orientado a `window.print()` y CSVs individuales (`deliverableCsvExport.ts`), sin paquete único `.zip` o `.xlsx` multi-hoja para el cliente. *Solución:* Botón "Descargar Carpeta de Cierre (.ZIP / .XLSX)".
* **[P2] `ZIP Mensual (CT + BN)` descarga 2 ZIPs separados** (`src/views/reportes/Anexo24Tab.tsx:121-162` vs. `sat-anexo24-zip.ts:86`): Dispara dos descargas (`ctZip` y `bnZip`) en lugar de usar `buildSatAnexo24CombinedMonthlyZip`. *Solución:* Unificar en un solo archivo ZIP.
* **[P2] Cierre Anual P13, Mes 13 y Asamblea P01–P04 fragmentados** (`PolizasView.tsx`, `DeclaracionAnualTab.tsx`, `AsambleaTraspasoModal.tsx`): Pasos repartidos entre `/polizas` y `/reportes` sin checklist guiado. *Solución:* Stepper guiado de Cierre Anual (P13 → Balanza 13 → Anual → Asamblea P01–P04).

---

## 4. Oportunidades de UI/UX y Ergonomía Contable

*(Análisis estático de código; `No verificado en vivo (análisis de código)`.)*

### Fortalezas Existentes
* Atajos productivos en pólizas (`PolizaMovementRow.tsx`: `F4` IVA 16%, `F3`/`"` Ditto; `PolizaMovementAmountCells.tsx`: `Enter` secuencial Cargo → Abono → siguiente fila; `PolizaEditorModal.tsx`: `Insert`, `Ctrl/Cmd+Enter`, `Alt+1..3`; `usePolizasKeyboardShortcuts.ts`: `Alt+N`, `F3`/`/`/`Alt+F`).
* Primitivas accesibles: `ModalShell.tsx` (`<dialog closedby="any">`, restauración de foco), `TableShell.tsx` (`role="region"`, `<caption>` oculta), `ToastContext.tsx` (`popover="manual"` `#toast-portal-popover` siempre sobre `<dialog>`, WCAG AAA), `AccountPickerCombobox.tsx` (`FloatingPortal` + virtualización) y `friendly-error.ts`.

### A. Quick Wins (< 1 día)

1. **[P1] Auto-commit accidental de la primera cuenta en `AccountPickerCombobox` al tabular sin escribir** (`src/components/account-picker/AccountPickerCombobox.tsx:176-183`): Al enfocar con `Tab` (`highlightedIndex = 0`), volver a presionar `Tab` sin escribir (`!isTyping && value === ''`) ejecuta `onChange(filteredAccounts[0].id)` asignando silenciosamente la primera cuenta del catálogo. *Fix:* Hacer commit en `Tab` solo si `(isTyping && query.trim().length > 0)` o si el usuario navegó con `ArrowUp`/`ArrowDown`.
2. **[P1] Falta de foco automático inicial en `PolizaEditorModal` al abrir captura** (`src/views/polizas/PolizaEditorModal.tsx:70,84-92`, `PolizaEditorHeader.tsx:223`): `conceptoInputRef` existe pero no se enfoca al abrir con `Alt+N`, obligando a dar 5–6 `Tab`. *Fix:* `useEffect` al abrir (`isOpen && !isPeriodLocked`) con `requestAnimationFrame(() => conceptoInputRef.current?.focus())`.
3. **[P2] `DashboardTrendSection.tsx` usa `<table>` cruda sin `TableShell`** (`src/views/dashboard/DashboardTrendSection.tsx:209`): Carece de `<caption>` accesible y `role="region"` enfocable. *Fix:* Envolver con `<TableShell caption="Tendencia mensual de ingresos, gastos y utilidad">`.
4. **[P2] `friendly-error.ts` no traduce códigos de negocio/SAT frecuentes ni errores de cuota** (`src/lib/friendly-error.ts:59-133`): Códigos como `PERIODO_BLOQUEADO`, `QUOTA_EXCEEDED`, `FIEL_INVALID` o SOAP SAT (`300`, `301`, `5001`, `5004`) caen en fallback genérico. *Fix:* Reglas explícitas en `toFriendlyErrorMessage`.
5. **[P3] Soporte de atajo `Ctrl+S` además de `Ctrl+Enter` en Pólizas** (`src/views/polizas/PolizaEditorModal.tsx:161-166`): Contadores acostumbrados a escritorio presionan `Ctrl+S` y el navegador abre "Guardar página como". *Fix:* Interceptar `Ctrl/Cmd+S` en el `<dialog>` para invocar `requestSubmit()` cuando la póliza sea válida.

### B. Mejoras Estructurales (1–3 días)

1. **[P1] Protección `beforeunload` ante cierre/recarga accidental con datos sin guardar** (`PolizaEditorModal.tsx`, `AccountEditorModal.tsx`, `CompanyOnboardingWizardModal.tsx`): Ningún formulario en `src/` registra `window.addEventListener('beforeunload', ...)`; presionar `F5` o `Ctrl+W` pierde una póliza sin guardar. *Fix:* Hook reutilizable `src/hooks/useUnsavedChangesGuard.ts` activo cuando `isOpen && isDirty`.
2. **[P2] Ergonomía de tabla ancha en `PolizaMovementsTable` a `1280px` / `1366px`** (`src/views/polizas/PolizaMovementsTable.tsx`, `PolizaMovementRow.tsx:85`): Dentro de `max-w-5xl` (`1024px`), la columna de cuenta (`min-w-[280px]`) más Referencia, Concepto, Cargo, Abono, Segmento/CFDI y acciones generan scroll horizontal interno en laptops estándar. *Fix:* Ampliar modal a `max-w-6xl` / `max-w-[1240px]` en `>= xl` y compactar/colapsar columnas secundarias para mantener `Cargo` y `Abono` siempre visibles.
3. **[P2] Unificar `EmptyState` accionable en vistas sin estado vacío guiado** (`ConciliacionBancosTab.tsx`, `BalanzaTab.tsx`): Pasar `emptyTitle`, `emptyDescription` y `emptyActions` directos al `TableShell`.
4. **[P3] Navegación de teclado en filas de `CfdiTable`** (`src/views/cfdi/CfdiTable.tsx`): Soportar `Space` para selección múltiple y `Enter` para abrir visor XML/póliza mediante *roving tabindex*.

---

## 5. Evaluación Comparativa: LibrePaq Pro vs. CONTPAQi Contabilidad

### 1. Matriz Comparativa Detallada

| Capacidad | CONTPAQi Contabilidad | LibrePaq Pro | Estado | Qué falta para cerrar la brecha |
| :--- | :--- | :--- | :--- | :--- |
| **Infraestructura y Nube** | Cliente-servidor Windows (SQL Server local/LAN); requiere VPN/RDP remoto. | SPA web cloud-native (React 19 + Supabase PostgreSQL + RLS + Edge Functions) + modo local SQLite/Hono + Sandbox Demo. | **Supera** | Soporte multi-región / app desktop opcional o modo offline unificado al cloud. |
| **ADD y Descarga Masiva SAT** | ADD maduro con descarga programada local, visor XML/PDF y asociación masiva probada. | Bóveda ADD (`AddCfdiView`), `sat-soap-sync` (SOAP v1.5 con `AMBOS`, `completed_package_ids`, backoff exponencial), cron (`sat-sync-cron.yml`), `sat-status-verify` (vigencia + EFOS 69-B), `CfdiInvoicePreviewModal` y exportación ZIP. | **Empate** *(con matiz)* | Orquestación SAT desatendida en SQLite local (descartada en `MAY-01`) y mayor madurez en volúmenes extremos (`>10k` XML/mes por RFC). |
| **Pólizas Masivas y Multi-Moneda** | Pre-pólizas configurables, contabilización masiva, multi-moneda, pedimentos y segmentos. | `accounting_rules` (`auto-poliza-rules.ts`), batch auto-poliza, REP `P`/Notas `E` (`auto-poliza-related.ts`), multi-moneda + FX (`auto-poliza-credit-note-fx.ts`, `tax-provision`), `PedimentoEditorModal`, `AsambleaTraspasoModal`, captura en centavos. | **Empate** | Reglas por palabras clave en concepto/descripción XML y prorrateo automático multi-segmento por línea. |
| **Catálogo e Importación Histórica** | Estándar de facto en México; importación/exportación nativa TXT/XML multi-ejercicio. | `catalogoMigrationParsers.ts` + `catalogoAnexo24XmlParser.ts` (CSV, TXT CONTPAQi, XML Anexo 24 `SaldoIni`/`SaldoFin`), `polizaImportParser.ts`, `replace_company_catalog_atomic`. | **Brecha Menor** | Importador guiado de **histórico completo de pólizas multi-ejercicio** desde TXT/XML nativo de CONTPAQi (con UUIDs y saldos por periodo). |
| **Conciliación Bancaria** | Conciliación por layout bancario; sin extracción IA nativa de PDF. | CSV + **extracción de PDF con Gemini 2.5 Flash** (`extract-bank-statement`), cruce 1:1, N:1 y N:M (`bank-n1-matcher.ts`, `apply_bank_nm_matches_atomic`), pólizas desde banco. | **Supera** | Sin Open Finance (descartado en `MAY-02` por ROI); depende de estabilidad/cuota de Gemini en PDFs atípicos. |
| **Anexo 24, DIOT, Día 17 y Anual** | Anexo 24 v1.3, DIOT, cédulas básicas; cálculo fiscal detallado suele hacerse en Excel. | Anexo 24 v1.3 (`CT/BN/BC/PL/XF/XC`) con validación `xmllint` en CI (`MAY-05`) y `XMLValidator` en navegador; DIOT A-29 multi-tasa; Papel Día 17 (`fiscal.engine.ts`, RESICO/PM); Declaración Anual (`annual-tax.engine.ts`); amarre 3 vías. | **Supera** | Recordatorios programados de vencimientos fiscales (pospuesto en `MAY-05`) y validación XSD WASM completa offline en navegador. |
| **Nómina, Activos e Inventarios** | Integración con CONTPAQi Nóminas; control básico de activos; requiere Comercial para PEPS/kardex. | `NominaImssTab` (amarre Nómina 1.2 + SUA/ISN), `ActivosFijosTab` (INPC, bajas, RESICO PM, póliza mensual), `InventarioCostoTab` (`ANALITICO`/perpetuo). | **Brecha Menor** | LibrePaq **no timbra nómina** ni lleva kardex/valuación PEPS/Costo Promedio por SKU. |
| **Multiusuario, RBAC y Portal Cliente** | Licenciamiento por usuario concurrente/equipo; sin portal web nativo para el cliente. | RBAC nativo (`SOCIO`, `CONTADOR`, `AUXILIAR`, `CLIENTE_LECTURA`) con RLS, `workspace-invites`, `DespachoMonitorPanel`, bitácora, portal solo lectura y `SuperAdminView`. | **Supera** | Flujo formal de **revisión/aprobación de pólizas** (`BORRADOR → REVISADA → APROBADA`). |
| **Reportes a la Medida y Hoja Electrónica** | **Hoja Electrónica (Excel)** con fórmulas en vivo contra SQL Server y editor de reportes. | Reportes financieros completos (Balanza, ER 7/12 col, BG, Auxiliares, NIF B-2/B-4), exportación `.xlsx`/`.csv`, sin add-in Excel en vivo ni constructor de reportes custom. | **Bloqueante** *(en despachos grandes)* | Constructor de reportes personalizados y API/conector Excel (PowerQuery / Add-in). |
| **Respaldos y Continuidad** | Respaldo `.bak` SQL Server local/programable. | Exportación/restauración JSON por empresa (`CompanyBackupBundle` + `restore_company_backup_atomic`), telemetría Sentry + Edge (`MAY-06`), CI con E2E (`MAY-04`). | **Brecha Menor** | **Respaldos cifrados programados en Supabase Storage** (pospuesto en `MAY-06`) y respaldo masivo de todo el despacho en 1 clic. |

### 2. Puntuación de Preparación (0–100)
* **Contabilidad Core:** `86 / 100`
* **Cumplimiento SAT:** `90 / 100`
* **Tesorería / Bancos:** `88 / 100`
* **Experiencia de Despacho:** `82 / 100`
* **Estabilidad Técnica:** `80 / 100`

### 3. Veredicto por Perfil
1. **PyME / Persona Física — `LISTO PARA SUSTITUIR`**: Supera a CONTPAQi en costo total, acceso web sin servidores/VPN, conciliación PDF con IA y cálculo automático de Día 17 / RESICO / Anual.
2. **Despacho Pequeño-Mediano (5–50 RFCs) — `LISTO CON RESERVAS MENORES`**: Semáforo multi-empresa, RBAC, portal cliente y descarga SAT nocturna dan ventaja operativa; la fricción principal es migrar históricos de CONTPAQi y respaldos programados del despacho.
3. **Despacho Grande / Corporativo (50+ RFCs) — `NO LISTO AÚN (BRECHAS BLOQUEANTES)`**: Bloqueado por ausencia de Hoja Electrónica / conector Excel en vivo, constructor de reportes a la medida y flujo de aprobación jerárquica de pólizas.

---

## 6. Plan de Acción Priorizado (Top 10)

Ordenado por relación **Impacto / Esfuerzo** para cerrar brechas críticas y habilitar la sustitución real de CONTPAQi:

1. **[Alto Impacto / Bajo Esfuerzo] Respaldos cifrados programados de despacho en Supabase Storage** (retomar ítem pospuesto de `MAY-06`) + botón de respaldo masivo de todo el despacho.
2. **[Alto Impacto / Bajo Esfuerzo] Correcciones inmediatas de integridad Demo y ergonomía de captura**: agregar guardas `isGuestDemoMode()` en `supabase-custom-inpc.ts` / `supabase-ronda11.ts`, corregir auto-commit de `Tab` en `AccountPickerCombobox`, foco inicial en `PolizaEditorModal` y hook `useUnsavedChangesGuard` (`beforeunload`).
3. **[Alto Impacto / Bajo Esfuerzo] Recordatorios programados de vencimientos fiscales** (Día 17, DIOT, Cierre Anual — pospuesto de `MAY-05`) vía webhook/email.
4. **[Alto Impacto / Esfuerzo Medio] Asistente de Migración Integral desde CONTPAQi**: importar en un solo flujo catálogo, saldos iniciales, pólizas históricas multi-ejercicio y UUIDs asociados desde `.txt`/`.xml` nativos.
5. **[Alto Impacto / Esfuerzo Medio] Flujo de revisión y aprobación de pólizas** (`BORRADOR` → `REVISADA` → `APROBADA`) para control entre Auxiliares y Contadores/Socios antes del cierre.
6. **[Alto Impacto / Esfuerzo Medio] Unificar auditoría bancaria multi-cuenta y mapeador CSV bancario**: consolidar todas las cuentas `102*` en `useDashboardManager.ts` y agregar asistente de columnas CSV en `ConciliacionBancosTab` como respaldo al lector PDF IA.
7. **[Alto Impacto / Esfuerzo Medio] Ampliar motor de `accounting_rules` y lote CFDI**: agregar selector de segmento/preview en `CfdiBatchActionBar`, reglas por palabras clave en descripción XML y prorrateo porcentual multi-segmento.
8. **[Muy Alto Impacto / Esfuerzo Alto] Constructor de Reportes Personalizados / Conector Excel (PowerQuery / Add-in)**: cerrar la brecha principal frente a la Hoja Electrónica de CONTPAQi.
9. **[Impacto Medio / Esfuerzo Medio] Ampliar cobertura E2E (`scripts/e2e-smoke.ts`) y descarga unificada de Dossier**: cubrir conciliación N:M, DIOT, Día 17 y cambio multi-empresa en navegador, además de descarga `.zip`/`.xlsx` única del Dossier.
10. **[Impacto Medio / Esfuerzo Alto] Submódulo de Kardex / Valuación de Inventarios (PEPS / Costo Promedio por SKU)** y validación XSD v1.3 WASM offline en navegador.
