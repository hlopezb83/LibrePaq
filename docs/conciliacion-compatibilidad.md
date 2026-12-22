# LibrePaq · Compatibilidad de integraciones y revisión de las 30 diferencias

> Seguimiento del paso 44 en [nueve funciones y cierre anual](conciliacion-nueve-rpc.md). La ruta de cinco parámetros ahora usa el mismo motor que el cliente nuevo.

**Solo laboratorio.** El ensayo 41–43 actualiza la [decisión provisional sobre 14 firmas](conciliacion-accesos.md). Las nueve apartadas deben seguir bajo revisión. Aplicar 39 en solitario interrumpiría al menos una integración. La alternativa probada requiere una copia sin tráfico durante la secuencia completa. No se ha autorizado ni probado un cambio en caliente.

## Qué encontramos en las integraciones

| Firma heredada | Evidencia | Decisión en la réplica |
|---|---|---|
| `admin_delete_company_cascade` | La Edge desplegada `admin-delete-workspace` v5 llama con `p_company_id`. La función de baja de espacio también la llama internamente | Conservar para servicio |
| `admin_delete_workspace_data` | Misma Edge, parámetro `p_target_user_id`. 13 ejecuciones externas con rol de servicio | Conservar para servicio |
| `create_poliza_atomic` | 391 ejecuciones autenticadas por PostgREST con parámetro `p_cfdi_id`. La aplicación publicada ya usa `upsert_poliza_atomic` | Conservar con permisos del invocador, sin acceso anónimo. Corregir el enlace al CFDI |
| `assert_period_unlocked` | Dependencia de la creación y modificación anteriores y del cierre en USD | Conservar para la creación, sin acceso anónimo |
| `create_organization_for_company` | Una ejecución autenticada vía PostgREST | Conservar y comprobar suspensión antes de la escritura privilegiada |
| `close_year_poliza_atomic` de siete parámetros | El cliente en Git usa cinco. El archivo publicado contiene el nombre y carece de los parámetros USD. Las dos versiones admiten valores predeterminados | Apartar solo la de siete. Mantener la de cinco. Falta confirmar clientes de cierre anual en USD |
| `accept_organization_invitation` | Sin llamada directa observada | Apartar. Confirmar clientes de invitaciones anteriores |
| `import_sat_69b_batch` | Sin llamada directa observada | Apartar. Confirmar importaciones programadas fuera de la base |
| `is_org_member` | Usada por `user_has_company_access`. Las homónimas de LibreCarga pertenecen a otra base | Apartar junto con sus dependencias |
| `role_rank` | Auxiliar de `is_org_member`. La constante TypeScript ROLE_RANK no es una llamada | Apartar |
| `update_poliza_atomic` | Depende del control de periodo. Sin llamada externa observada | Apartar. Confirmar clientes antiguos |
| `upsert_demo_fiel_credentials` | Llama a `user_has_company_access` | Apartar. Mantener inactiva la ruta de demostración |
| `user_can_write_company` | Depende de `user_has_company_access` | Apartar |
| `user_has_company_access` | Usada por la variante USD, credencial de demostración y permiso de escritura | Apartar con esas rutas |

Las cinco recuperadas son exclusivas de la réplica. La base nueva de Git no instala operaciones antiguas. Los usuarios normales carecen de ejecución de las dos bajas. La administración actual mediante `admin-ops` v13 usa otra función, `delete_company_cascade`. No se invocaron las dos bajas heredadas. La existencia de sus llamadas en código desplegado acredita dependencia del contrato. No identifica al último usuario de la Edge.

### Fuentes y límites

- Referencia de estructura y permisos actualizada en modo de solo lectura. Se revisaron las diez funciones Edge instaladas, 96 archivos y 20 llamadas directas mediante análisis sintáctico. Dos llamadas usan nombres apartados. La Edge de LibreCarga v2 invoca ocho rutas `lc_*`. También se buscó el nombre de cada firma en los textos. Revisados LibrePaq 6c9ce96, LibreCarga f2f91f8, el árbol de integración y 67 archivos JS públicos alcanzables desde LibrePaq. La búsqueda indexada de GitHub omitió un control conocido y se descartó como prueba de ausencia.
- Los contadores globales mostraron uso de rutas de administración, creación de póliza y alta de despacho. No identifican a clientes ni confirman el resultado de las operaciones.
- La muestra de pasarela de 24 horas y la revisión de tareas programadas no acreditan ausencia de clientes externos. No se verificaron integraciones de terceros sin trazas disponibles.

## Inventario de las 30 entradas originales

| Entradas | Objeto | Decisión |
|---:|---|---|
| 1 | `accounting_rules_deductible_pct_check` | Exigir 0 a 100. El conteo de registros fuera de rango fue cero al consultar. Rechazar nuevos extremos inválidos |
| 2 | FK de `bank_statement_matches` con los nombres `statement_line_id_fkey` y `bank_line_id_fkey` | Misma columna y cascada. Renombrar conservando la relación |
| 2 | Restricción `bank_statement_matches_statement_line_id_movement_id_key` e índice asociado | Conservar el índice único independiente `idx_bank_statement_matches_pair`. Se comprobó la ausencia de referencias externas a la clave duplicada |
| 1 | `chk_poliza_movements_non_negative` | Redundante. La misma condición `chk_poliza_movements_nonneg_xor` ya quedó validada en el paso 35 del laboratorio. En la referencia remota sigue pendiente esa validación |
| 3 | Restricción e índice `uq_polizas_company_folio` e índice `uq_polizas_folio_period` | Adoptar el índice único por empresa, tipo, ejercicio, periodo y folio. El cliente reconoce el nombre de la restricción de Git |
| 1 | `idx_accounting_rules_company_priority` | Conservar empresa, activo y prioridad. Git tenía empresa y prioridad descendente. Comparar tiempos de consulta sin filtro activo antes de publicar |
| 1 | `idx_companies_organization_id` | Conservar el índice completo utilizado en la referencia. Git excluía los valores nulos |
| 15 | Funciones con cambios de sangría | Sin reescritura. Contrastar el par exacto de huellas de cada definición |
| 1 | `apply_depreciation_poliza_atomic` | Mismo texto ejecutable tras retirar exclusivamente tres líneas de comentario de Git y la sangría |
| 3 | Definición, propietario y ejecución de `rls_auto_enable()` | Mantener el evento de plataforma `ensure_rls` y comprobarlo en la recuperación del clon |

Las 15 funciones del grupo de sangrías son `admin_get_company_detail`, `admin_get_platform_summary`, `admin_get_sat_health`, `admin_list_audit_logs_paginated`, `admin_list_companies_paginated`, `ensure_company_organization_exists`, `escape_like_pattern`, `get_platform_role`, `has_platform_access`, `is_period_locked`, `is_platform_superadmin`, `protect_user_profiles_privileged_cols`, `reclassify_account_movements_atomic`, `sync_cfdi_sat_external_status` y `try_timestamptz`. Se comprobó la coincidencia línea por línea tras normalizar retornos de carro y sangría, descartando literales multilínea o bloques anidados que pudieran invalidar esta comparación. El control automático posterior exige las dos huellas exactas por firma.

El comparador estricto mantiene **34 entradas**. Permanecen 16 de formato y 3 de plataforma. Recuperar 5 funciones agrega 15 entradas por definición, propietario y permiso. Se corrigieron las 11 de restricciones e índices. El control suplementario exige exclusivamente esta lista. Una firma cambiada, un privilegio distinto o un índice modificado hacen fallar la verificación. No hay equivalencia literal de los dos catálogos.

## Pruebas y límites para una entrega posterior

- `node scripts/ci/librecarga-sql.mjs` comprueba instalación y actualización, 33 suites por ruta, bloqueos, concurrencia y restauración. `node scripts/ci/erp-api-local.mjs` prueba sesiones sintéticas en Git. En el clon se ejecutó además `erp-roles.mjs --access --dossier --compat`. Se usaron 19 perfiles, incluidos servicio y anónimo. OpenAPI se consultó mediante GET para comprobar qué contratos expone cada rol.
- Las dos bases con el expediente de prueba produjeron las mismas 87 mediciones. La creación anterior omitía `poliza_cfdis`. El paso 43 toma el UUID del comprobante bloqueado de la misma empresa y rechaza contradicciones. La prueba compara el resultado con el formato de movimientos que envía el cliente actual, comprueba las dos partidas, el encabezado, el vínculo del documento y la tabla de relaciones. Se comprobó el rechazo durante un periodo cerrado. No se reconstruyeron relaciones históricas ni se certificó una equivalencia para todos los casos de múltiples CFDI.
- `node scripts/ci/erp-diff.mjs replica.json git.json` mantiene el código 2. `node scripts/ci/erp-reviewed.mjs replica.json git.json` comprueba las 34 huellas y posiciones esperadas con manifiestos preparados con los mismos módulos. `node scripts/ci/erp-edge-contracts.mjs directorio` inspecciona copias locales por función, sin ejecutarlas. No versionar las copias ni los documentos fiscales.
- Se ensayó restauración con datos sintéticos y nueve funciones apartadas. El respaldo por esquemas requiere reponer el evento de plataforma en el clon y comprobar su efecto. No equivale a recuperar todo el servicio administrado.
- Antes de considerar una publicación, confirmar clientes históricos y flujos USD con sus responsables, revisar los vínculos faltantes con documentos reales sin modificarlos, probar tiempos de bloqueo y reversión y resolver si el propietario pertenece al despacho. Mantener las migraciones fuera de producción hasta tener una estrategia sin interrupción y autorización específica.
