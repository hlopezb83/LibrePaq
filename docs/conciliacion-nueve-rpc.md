# LibrePaq · Nueve funciones heredadas y cierre anual

Revisión del 21 de diciembre de 2026 en México. Continuación de la [revisión de integraciones](conciliacion-compatibilidad.md). El cambio 44 se probó en copias aisladas. La base de producción continúa con las dos versiones del cierre anual. No se modificaron clientes, pólizas, declaraciones ni cuentas reales.

## Decisión

Mantener nueve firmas en el archivo privado de la réplica y conservar sus definiciones para revisión. No hay evidencia de una llamada externa directa a esas nueve firmas en las fuentes examinadas. Hay una integración activa con el **mismo nombre** de una de ellas. El navegador de LibrePaq pide cinco argumentos. La firma archivada define siete, con los dos últimos opcionales.

En una copia del catálogo original, PostgREST respondió HTTP 300, código `PGRST203`, a la petición de cinco argumentos. La petición no alcanza PostgreSQL cuando la API no puede elegir la función. Esto explica por qué los contadores SQL no bastan para detectar clientes. Es una reproducción de laboratorio. No se verificó que alguien intentara cerrar el año en el servicio real.

## Revisión individual

| Firma | Evidencia y sustitución | Acción pendiente |
|---|---|---|
| `accept_organization_invitation(text)` | Escribía en las antiguas membresías de organización. La Edge `workspace-invites` v13 usa `workspace_members`. No había invitaciones antiguas vigentes ni aceptadas en el corte | Comprobar enlaces enviados por terceros antes de descartar el archivo |
| `close_year_poliza_atomic` con siete argumentos | La aplicación publicada y el historial consultado usan el contrato de cinco. La variante antigua usa permisos de organización e intenta eliminar la póliza con un argumento cuando el catálogo ofrece dos. No se observaron pólizas del periodo 13 | Conservar el acceso actual de cinco argumentos mediante el cambio 44. Pedir confirmación de integraciones anuales USD antes de cualquier baja definitiva |
| `import_sat_69b_batch(jsonb)` | La Edge `sat-status-verify` v19 consulta y guarda directamente el padrón en `sat_efos_69b` con su servicio. El lote antiguo depende del superadministrador | Confirmar si hay importadores programados en otros servidores |
| `is_org_member(text,text)` | Dependencia de 13 políticas y de `user_has_company_access`. Consulta `organization_members`. El nombre en tipos generados de LibreCarga pertenece a otra base | Contrastar las asignaciones actuales por despacho, empresa y usuario |
| `role_rank(text)` | Clasifica cuatro roles para `is_org_member`. La constante de TypeScript del mismo nombre es local | Conservar la comprobación de permisos efectivos en las pruebas |
| `update_poliza_atomic(text,jsonb,jsonb)` | La versión antigua altera partidas y conciliaciones. El cliente actual guarda mediante `upsert_poliza_atomic` | Revisar clientes anteriores que aún editen pólizas conciliadas |
| `upsert_demo_fiel_credentials` con ocho argumentos | Ruta de demostración, sin llamadas detectadas. Usa la comprobación anterior de empresa | Mantenerla fuera de la API. No se probaron credenciales reales |
| `user_can_write_company(text,boolean)` | Delega en el permiso anterior de empresa según el mínimo de auxiliar o contador. Sin políticas que la invoquen directamente | Mantener la decisión de escritura en las reglas actuales |
| `user_has_company_access(text,text)` | Dependencia de 61 políticas y tres funciones antiguas. La autorización actual evalúa el rol efectivo de la empresa, la asignación y la suspensión | Revisar excepciones de membresía antes de cada migración |

Trece y sesenta y una comparten una política. En total, 73 políticas distintas sobre 20 tablas del servicio real dependen de los auxiliares antiguos. En la copia, al terminar el paso 37 quedaban 57 limitadas al propietario y 16 para usuarios autenticados. Después del 38 quedaron cero dependencias de estas nueve firmas. El 39 solo puede evaluarse tras cambiar las reglas. El 41 recupera las cinco funciones con evidencia de uso o dependencia que se identificaron en la ronda anterior. No aplicar pasos intermedios con tráfico activo.

La consulta agregada tampoco encontró propietarios de organización distintos del propietario de empresa, ni miembros activos de la organización anterior con otras empresas y sin correspondencia de despacho. Estos conteos no validan todos los niveles de acceso.

## Evidencia externa y alcance

- Los diez servicios Edge de LibrePaq se descargaron de nuevo mediante la API de administración de solo lectura. Se revisaron 96 archivos, 20 llamadas directas y dos comprobaciones de tipo. Ninguna invoca las nueve firmas. LibreCarga integra sus operaciones por rutas `lc_*`.
- Se examinaron 67 archivos JavaScript públicos alcanzables desde la aplicación. El cliente de cierre envía `p_company_id`, `p_ejercicio`, `p_poliza`, `p_movements` y `p_switch_to_period_13`. También se buscó en el historial disponible de código cliente, scripts y funciones de LibrePaq. Se verificaron las ramas principales de LibrePaq en 6c9ce96 y LibreCarga en f2f91f8.
- [Consulta agregada reproducible](../scripts/ci/erp-uso-heredado.sql). La muestra incluye actividad de otras rutas y ninguna invocación directa de las nueve firmas. No permite descartar consumidores externos inactivos durante la observación.
- La muestra de pasarela de 24 horas y la revisión de tareas programadas no acreditan ausencia de clientes externos. No se verificaron integraciones de terceros sin trazas disponibles.

## Cambio 44 y pruebas

La interfaz de cinco argumentos conserva el quinto opcional y la respuesta JSON. Delega el cálculo en `erp_close_year` con los permisos del usuario. Ambos clientes reutilizan la póliza y el folio. La interfaz anterior ya no permite al rol técnico de servicio omitir los controles de cierre en la copia. Confirmar esta decisión con cualquier consumidor de servicio antes de una publicación. Los parámetros exclusivos de la variante USD se rechazan. Se preserva el ajuste cambiario existente. La creación automática de un nuevo ajuste USD queda fuera del cambio.

- [Migración de compatibilidad](../supabase/migrations/20261229000044_erp_cierre_compatible.sql) y [prueba de firmas y cierre](../supabase/tests/erp-retiro-rpc.sql).
- `node scripts/ci/librecarga-sql.mjs` verificó instalación y actualización, 34 suites por ruta, concurrencia y restauración. `node scripts/ci/erp-api-local.mjs` prueba el acceso desde el cliente. Las dos copias con expediente se probaron además con 19 perfiles, dos rutas, seis solicitudes simultáneas, una sola póliza y tres variantes de llamada USD rechazadas.
- Coincidieron 89 mediciones de control entre ambas bases. Se restauraron las nueve funciones privadas sin conceder acceso a otros roles. Se probaron casos negativos con permisos adicionales y una firma renombrada. El comparador estricto mantiene las 34 entradas explicadas en la etapa previa.
- La siguiente decisión requiere comprobar los consumidores externos y el procedimiento anual en dólares con sus responsables. Conservar la copia de recuperación y ensayar el cambio completo sin tráfico antes de autorizar una publicación. Esta validación no acredita el cierre contable de octubre o noviembre.
