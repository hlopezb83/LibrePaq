# IVA retenido y expediente fiscal del despacho

El expediente usa una captura manual de los datos que figuran en cada PDF. La presentación de declaraciones, la conciliación bancaria y los ajustes de pólizas siguen siendo tareas independientes.

## Alta y baja del personal del despacho

La plataforma verifica una vez la identidad del titular y el despacho. El custodio contrasta la cuenta confirmada con el propietario de la organización y registra ambos identificadores, la fecha y el respaldo de la comprobación en `fiscal_firms`. Una empresa que lleva su propia contabilidad no obtiene este permiso por crear una cuenta, invitarse o tener varios RFC.

1. **Titular.** Selecciona la empresa. Si tu despacho está verificado y la empresa está bajo tu titularidad, ya puedes consultar, adjuntar, descargar y aprobar revisiones. No hace falta invitarte.
2. **Equipo.** En **Ajustes → Equipo y Bitácora** invita al colaborador con su correo individual, rol y empresas. Espera a que inicie sesión con ese correo y aparezca activo. El acceso general a la empresa es independiente del permiso fiscal.
3. **Permiso fiscal.** En **Permisos del expediente fiscal → Consultar permisos**, confirma el RFC y pulsa **Autorizar expediente** junto al correo. Repite para cada cliente que corresponda. Los auxiliares trabajan con documentos. Los contadores y socios también pueden aprobar si su rol en la empresa lo permite. Sólo el titular delega. Los clientes de lectura y el personal de plataforma quedan excluidos.
4. **Baja.** Pulsa **Retirar acceso** en cada cliente o revoca la membresía del despacho. Los cambios de rol, identidad o asignación pueden requerir una nueva autorización. El servidor valida cada operación. Cierra sesiones y controla las copias ya descargadas. El historial de altas y bajas se conserva en `fiscal_company_grants`.
5. **Cambio de titular o baja de despacho.** El custodio registra la revocación en `revoked_at`, conserva el respaldo y verifica de nuevo antes de activar con nueva fecha. El registro revocado bloquea el acceso. Al activar un despacho hay que conceder los permisos individuales por cliente, incluidos los empleados que ya tenían acreditación independiente.

### Compatibilidad para despachos sin registro de titular

El padrón inicia vacío. La invitación, el acceso del propietario y los permisos de soporte por sí solos no habilitan documentos. La autorización se comprueba en el servidor en cada operación.

1. El responsable del despacho entrega al operador independiente la constancia de pertenencia del empleado, la identidad individual, el despacho, las empresas autorizadas y el rol requerido. Conservar la autorización en el canal privado de administración.
2. El operador verifica al solicitante por un canal independiente. Comprueba que el perfil y la membresía estén activos y que haya una sola asignación para esa persona en el despacho. El expediente requiere como mínimo auxiliar para cargar o descargar, y contador o socio efectivo para aprobar.
3. Un custodio autorizado con acceso de mantenimiento registra en `fiscal_staff_accreditations` el identificador del despacho `workspace_id`, el del empleado `user_id`, la identidad individual del verificador `approved_by`, la hora efectiva `approved_at` y la referencia de autorización en `reason`. El verificador debe ser independiente del empleado y del propietario. Dejar `revoked_at` sin valor. Usar los identificadores del entorno correspondiente. Cada instalación mantiene su propio padrón.
4. Al retirar acceso registrar de inmediato la hora en `revoked_at`. Cualquier valor bloquea la siguiente operación, incluso si la fecha está en el futuro. Para reactivar, conservar en el expediente de administración el estado previo y exigir una nueva verificación. No existe alta automática desde invitaciones ni escritura del padrón mediante la API.
5. Verificar el alcance con una cuenta individual. Una pantalla ya abierta puede conservar metadatos hasta volver a consultar. Cerrar las sesiones al retirar al empleado. La baja conserva la bitácora y las revisiones.

La identidad real de quien maneja la base se acredita fuera de la aplicación. Las credenciales de mantenimiento son de uso exclusivo del custodio. Conservar también el ZIP y el respaldo de la base completa con acceso restringido. El respaldo ordinario de la aplicación no incluye los PDF.

## Procedimiento mensual

1. **Auxiliar.** Selecciona el RFC y mes de la obligación. En **Reportes → Dossier de Cierre** o **Bancos → Día 17**, abre **Expediente fiscal privado** y pulsa **Consultar documentos del mes**. El apartado sólo se muestra al personal autorizado. El cliente conserva la consulta que ya tenía.
2. **Auxiliar.** Coteja RFC, periodo, número de operación y versión en el original. Registra declaración y acuse bajo el mismo folio y fecha de presentación. Para una complementaria elige la versión anterior del mismo tipo. Se conservan ambos originales. Registra por separado cada folio del mes.
3. **Auxiliar.** En la declaración captura una obligación por línea. Usa IVA-RET para IVA retenido a proveedores, IVA para IVA propio e ISR para ISR propio. Usa claves consistentes para las demás obligaciones. En caso de cero registra IVA-RET 0.00. Una obligación ausente requiere revisión. Un cero declarado no requiere recibo de pago. Para registrar un desglose, escribe clave, cargo principal, saldo a favor, actualización y recargos separados por espacios. Por ejemplo, IVA 0 1250 0 0 registra $1,250 a favor e ISR 300 0 1 4 registra $300 de principal y $5 de accesorios. El saldo a favor de la declaración queda documentado y requiere su propio cotejo antes de utilizarlo.
4. **Tesorería y auxiliar.** Coteja cada recibo con banco, referencia y línea de captura. Para un pago agrupado desglosa los principales por obligación en el mismo recibo. Registra por separado la actualización y los recargos. En pagos parciales usa la referencia bancaria única de cada cargo. Conserva las líneas de captura y el detalle de la asignación en el papel de trabajo. Nunca registres el mismo pago con dos referencias distintas.
5. **Contador o socio.** Compara IVA retenido por pagar en Día 17, lo declarado y los recibos. Abre el auxiliar por proveedor y compara cada UUID. Los importes validados se registran por folio, no se distribuyen automáticamente entre proveedores. Indica el principal validado en banco, el saldo del origen en 119-01-002 y cuánto procede aplicar o llevar a gasto. Registra UUID, póliza, REP, banco y el razonamiento, especialmente en pagos tardíos, diferencias por redondeo y parcialidades. Si falta soporte deja pendiente la aplicación. Revisa la procedencia del mes de destino antes de confirmar.
6. **Contador o socio.** Comprueba el resultado en Día 17 del mes siguiente, el resumen, la exportación y la provisión. Cada revisión sustituye el total aprobado del mes de origen. Si ya había una aplicación, captura los totales revisados, nunca sólo el incremento. La pantalla conserva versiones y autores. La revisión no crea una póliza ni envía información al SAT.
7. **Responsable del cierre.** Descarga el ZIP. Conserva el índice con las huellas, los PDF y la conciliación en el canal privado del despacho. Valida la provisión contra la balanza. Antes de liberar el cierre compara la declaración presentada con la cédula autorizada y explica cada diferencia.

## Señales que requieren detener la aplicación

| Situación | Acción |
|---|---|
| Declarado cero con obligación en libros | Mantén cero aplicado y revisa el origen con el contador. Investiga si procede una complementaria. |
| Cargo 118 por el IVA completo y abono 216 por la retención | Revisa la póliza, el CFDI y el pago. La alerta automática identifica coincidencias exactas vinculadas a un solo comprobante. Concilia por separado las agrupadas y las que carecen de vínculo. |
| Falta una cuenta o tiene una función distinta | Verifica 119-01-001 para IVA de facturas por pagar, 119-01-002 para IVA retenido diferido, 216-02-002 para retención en PPD pendiente y 216-01-002 para la exigible. Comprueba 216.09 para ISR RESICO y 216.11 para IMSS. Somete cualquier alta o reclasificación a autorización. |
| Hay cierre mensual o anual, declaración de IVA de destino o provisión registrada | Adjunta evidencia y documenta la diferencia. Escala cualquier reapertura al responsable fiscal. No elimines una póliza ni cambies el periodo para saltar el bloqueo. |
| Se requiere aplicar en otro mes, acumular varios folios simultáneos de IVA-RET o reasignar un pago entre folios | Conserva toda la evidencia. El flujo ordinario cubre un folio vigente por origen y el destino mensual inmediato. Deja el caso pendiente para dictamen. |
| El monitor, la DIOT y Día 17 difieren | El monitor estima con CFDI. La DIOT recoge el flujo por proveedor. Día 17 incorpora las aplicaciones autorizadas y los saldos contables. Compara el IVA corriente neto por separado del liberado desde 119. |

## Pruebas reproducibles

- Ejecutar bun run typecheck, bun test y bun run build en una copia sin credenciales reales. Las pruebas de SQLite usan el preámbulo de tests/setup-test-db.ts y una base en memoria.
- Ejecutar bun scripts/e2e-expediente-fiscal.mjs con Chrome o Edge local. Simula la identidad y la cédula, usa las rutas de SQLite y genera tres PDF temporales. Verifica el acceso de cliente, la revisión, la proyección del mes siguiente y los originales del ZIP byte por byte.
- Para el contrato de PostgreSQL usar exclusivamente una instancia desechable aislada. Ejecutar con psql -v ON_ERROR_STOP=1 los archivos siguientes en orden.

  1. tests/fixtures/fiscal-evidence-schema.sql
  2. supabase/migrations/20261229000027_fiscal_evidence.sql
  3. tests/fixtures/fiscal-evidence-contract.sql

- El primer archivo simula identidad, roles y tablas contables. No instalar archivos de pruebas en Supabase. La prueba recorre declaración, acuse, recibo, deduplicación, consulta directa denegada, acceso a otra empresa, bloqueo anual, revisión concurrente obsoleta y aplicación diciembre a enero.
- La prueba de 36 archivos usa contenidos sintéticos y verifica 18 pares, 49 conceptos y reintentos. El control de PDF revisa nombre, tamaño de hasta 6 MiB, encabezado y fin de archivo. El despacho verifica la legibilidad y los datos del original. La huella SHA-256 sólo comprueba integridad binaria.
- El servidor local requiere una sesión JWT verificada fuera de las pruebas. Las autorizaciones del servidor y de PostgreSQL prevalecen sobre lo visible en pantalla. La tabla privada conserva documentos y revisiones en la misma base. El ZIP contiene información confidencial.

## Antes de habilitar en un entorno compartido

Probar con el esquema completo y los roles reales en un entorno de preproducción autorizado. Verificar documentos reales, clasificación, recibos, legibilidad, carga y descarga de ZIP, límite del proxy, resguardo y restauración de archivos. Confirmar el cotejo por UUID y banco y la conciliación con la declaración del mes anterior. Los cálculos consultados se reconstruyen con las reglas actuales. Conservar la versión autorizada de cada cierre antes de comparar. El catálogo, los saldos históricos, la presentación y cualquier corrección requieren un dictamen independiente.

Aplicar primero la migración aprobada y verificar los permisos antes de habilitar el cliente nuevo. Si falla la lectura de aplicaciones, investigar la migración y el acceso. Ante discrepancias suspender aprobaciones y preservar la bitácora, los documentos y la última cédula validada. Evitar volver a utilizar el arrastre automático para presentar una declaración.
