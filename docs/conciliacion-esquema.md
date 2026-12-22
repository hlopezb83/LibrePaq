# Conciliación del esquema de LibrePaq

> Corte histórico 28–36. Para el estado posterior consulte [tablas, autorizaciones y pruebas 37–40](conciliacion-accesos.md).

**Dictamen de laboratorio · detener la liberación.** Dos reconstrucciones desde el mismo historial de Git coinciden. La actualización de una réplica de la estructura instalada mantiene diferencias. Una prueba verde de reconstrucción interna por sí sola es insuficiente para publicar.

El punto de partida es `6c9ce96165d18d8c885a04f270b369c1b2bdd941`. Los números de migración ordenan scripts, no acreditan la fecha de ejecución. El expediente fiscal de la rama independiente `a4aaed3` se ensaya por separado.

## 1. Control del historial

[Inventario](../scripts/ci/erp-history-26.json) con 144 tuplas de versión, nombre, evidencia y pareja. Administración de base de datos conserva el historial. Desarrollo valida los objetos y el despacho valida sus efectos contables.

| Clase | Cantidad | Tratamiento |
|---|---:|---|
| text | 44 | Coincidencia de texto con ajustes de extremos, separadores y saltos. Conservar |
| normalized | 16 | Coincidencia al compactar espacios. Revisar literales y efectos antes de admitir equivalencia |
| no_sql | 17 | Registro sin sentencias. Recuperar evidencia de despliegue y contrastar cada objeto. Bloquear la repetición |
| git_only | 38 | Usar solo en reconstrucción local. Rastrear sucesores antes de proponer cambios nuevos |
| candidate | 7 | Versión remota de una pareja con nombre coincidente. Comparar definiciones y efectos |
| name_conflict | 1 | Ronda 4 remota 20261124024133 de 600 bytes frente a 20261124000007 de 35 959 bytes con cuatro funciones. Tratarlas por separado |
| remote_only | 21 | Determinar consumidor, responsable y vigencia antes de adoptar o retirar |

Las ocho contrapartes locales ya cuentan entre las 38 de Git. Ninguna pareja se marca automáticamente como aplicada. Conservar los 115 archivos originales y sus huellas en [history.json](../scripts/ci/history.json). Las nueve migraciones nuevas 28–36 llevan la rama a 124. La 27 está reservada para la propuesta de expediente.

## 2. Contratos críticos

* **28, cierre anual.** El cliente llama a `erp_close_year`. Rechaza respuestas sin confirmación, comprueba autorización del despacho, ejercicio, bloqueo, cargo y abono, reutiliza el folio de un cierre identificado y evita sustituir uno con movimientos bancarios o valuación USD detectados. Mantener las dos firmas históricas de la réplica mientras se inventarían sus consumidores. El cálculo de saldos sigue en el cliente. La prueba simultánea usó seis peticiones equivalentes. Sigue pendiente validar cierres con ajustes en divisas y concurrencia con captura de pólizas de otro usuario. El bloqueo de la tabla de periodos merece prueba de carga.
* **29, padrón 69-B.** El par situación y estado de tercero se propone como PRESUNTO → PRESUNTO_EFOS, DEFINITIVO → DEFINITIVO_EFOS, DESVIRTUADO → DESVIRTUADO y FAVORABLE → LIMPIO. Se acepta SENTENCIA_FAVORABLE como etiqueta de entrada. El registro conserva la situación favorable. Es una propuesta de correspondencia del producto pendiente del responsable fiscal. La carga identifica la fila desconocida y evita que una presunción desplace un registro concluyente. Los fallos de transporte entre bloques de 500 requieren revisión y reintento.

## 3. Autorización del despacho

Las migraciones 30, 32 y 35 exigen condiciones de partida. En la réplica quedan 57 políticas de una vía paralela de organización limitadas a postgres. No se cambian membresías. Se comprueba el alta de perfiles sin asignar privilegios desde metadatos del solicitante, el acceso al historial y los disparadores contables. Las invitaciones y membresías de organización antiguas quedan sin privilegios directos para usuarios de API ordinarios. Los roles de plataforma y el servicio requieren revisión independiente.

| Perfiles de ensayo | Ver póliza | Cerrar P13 | Consultar y subir al expediente 27 | Permiso para aprobar |
|---|---|---|---|---|
| Propietario, socio, contador | Sí | Sí | Sí | Sí |
| Auxiliar, contador restringido a auxiliar | Sí | No | Sí | No |
| Cliente, cliente con excepción de contador, socio reducido a lectura | Sí | No | No | No |
| Soporte, administrador de plataforma, facturación de plataforma, sesión de soporte, servicio | Sí | No | No | No |
| Suspendido, revocado, invitado, otra identidad, asignado solo a otra empresa, anónimo | No | No | No | No |

Matriz observada para las asignaciones concretas de dos empresas de prueba. Los perfiles de plataforma también tenían asignación sintética. El expediente rechazó acceso directo a su tabla en los 19 contextos. La última columna registra la facultad devuelta por el servidor. La prueba transaccional del expediente también comprobó que un auxiliar no puede aprobar. No acredita una aprobación fiscal real. No conceder por analogía acceso a otras empresas, e.firma ni documentos. Confirmar titularidad del propietario real y revisar excepciones heredadas de plataforma antes de cualquier despliegue.

## 4. Integridad contable y respaldo

* **31 y 33.** Conservar las columnas auxiliares del CFDI sin sumarlas de nuevo al IVA, dirección ANY, estado inactivo y condición de texto de las reglas. La palabra se busca en el concepto principal sin distinguir mayúsculas. Producto debe validar este criterio. Si hay CFDI históricos sin desglose, detener y cotejar contra XML.
* **32.** Añadir almacenes de compatibilidad solo donde faltan los cuatro. Mantener siete disparadores de bitácora y un control diferido adicional de partida doble. Revisar los campos que pueden conservarse en los JSON de auditoría y quién puede verlos.
* **34 y 35.** No redondear conciliaciones existentes, no deducir el origen de un enlace histórico ni reclasificar registros 69-B incompatibles. Los controles de integridad pueden requerir lecturas completas y bloqueos. Medir fuera de producción.
* **36.** Conservar el origen MANUAL o AUTO y el importe de un enlace bancario. Un archivo antiguo sin origen mantiene el valor predeterminado AUTO por compatibilidad. No emplearlo como prueba del mecanismo real de conciliación. Los respaldos previos sin desglose tampoco acreditan que los impuestos sean cero.

## 5. Reproducción en laboratorio

Ejecutar en un checkout aislado sin secretos del proyecto, con dependencias instaladas y las imágenes locales. El ejecutor SQL exige Docker local, contenedores sin red y tareas cron detenidas. El manifiesto es de uso interno. No subir respaldos ni archivos de configuración a Git.

```powershell
node scripts/ci/erp-install.mjs
$env:BASE_SHA = git rev-parse 6c9ce96
node scripts/ci/librecarga-sql.mjs --manifest ../git-nuevo.json
node scripts/ci/erp-diff.mjs --sql
node scripts/ci/erp-diff.mjs ../replica-actualizada.json ../git-nuevo.json
```

El primer comando valida nombres y SHA-256. La opción `--local-output archivo-nuevo.sql` ensambla un script para **psql** y rechaza sobrescribir un archivo. Requiere un entorno Supabase descartable con esquemas, roles y servicios preparados. Usa [las adaptaciones históricas](../scripts/ci/librecarga-history.mjs) de dependencias, representante legal y segundo disparador. La instalación literal continúa bloqueada. La migración inicial incorpora cinco empresas de ejemplo y la 20261126000002 registra su versión en la tabla ficticia. Separar datos de ejemplo antes de usar un instalador operativo.

La CI prueba ruta nueva y actualización parcial de Git, restaura public, auth y storage en otra base con propietario postgres, compara filas, secuencias, esquema, resultados contables y rechaza una política inesperada. El entorno simplificado de CI usa sustitutos de Auth y Storage.

Para la tercera ruta, reconstruir por separado desde metadatos privados autorizados, sin filas de negocio, con Auth, PostgREST, Storage y dos empresas ficticias. Preparar las definiciones estáticas del bucket de PDF y el control de frecuencia del SAT. Verificar antes de migrar que la copia coincide con el catálogo de partida. Aplicar solo 28–36 en orden, cada una en su propia transacción. Suspender si cambia una firma o precondición.

`erp-diff.mjs --sql` **imprime** una consulta de solo lectura. En el contenedor de la réplica guardar su salida con psql -XqAt y ON_ERROR_STOP. El comparador de 19 categorías devuelve 0 con igualdad, 2 con diferencias y falla ante registros incompletos. Izquierda corresponde a la réplica y derecha a Git. Las huellas detectan cambios de definición y permisos. No demuestran equivalencia semántica ni sustituyen una revisión del historial y los datos.

En el cliente de pruebas aislado, con PostgREST escuchando solo dentro de la misma red local, usar [la prueba 69-B](../scripts/ci/erp-contract-smoke.ts) compilada para Node y [la matriz de roles](../scripts/ci/erp-roles.mjs). Esta última exige ERP_TEST_ONLY=isolated-26, TEST_ANON, TEST_SERVICE y /tmp/actors26.json con sesiones sintéticas de GoTrue bajo la propiedad access de cada alias. Requiere los identificadores demo-26, other-26 y las cuentas account-a y account-b. Ejecutar la opción --dossier solo después de ensayar la migración 27 en una copia y su prueba erp-expediente.sql. Para repetir cargas usar un entorno nuevo.

## 6. Decisión y reversión

**Mantener bloqueada la publicación** ante cambios inesperados de catálogo, permisos sin confirmar, diferencias contables, restauración incompleta o historia sin explicación que se pretenda ejecutar. El paso por CI verifica Git. Comparar además la réplica externa sin omitir advertencias de autorización.

| Grupo | Si falla en laboratorio |
|---|---|
| 28 | Detener el cliente nuevo, revertir la transacción y verificar póliza, movimientos, folio, periodo y vínculos anteriores |
| 29 | Detener carga y sincronización, restaurar el punto previo y comparar situación, fechas y terceros. Conservar el lote rechazado |
| 30, 32, 35 | Revertir la transacción abierta. Para pasos ya confirmados, restaurar el catálogo y las políticas en otra base aislada antes de repetir los 19 perfiles. No reabrir permisos por defecto |
| 31, 33, 34, 36 | Volver al respaldo verificado en una base nueva. Comparar XML, importes, reglas, conciliaciones, índices y apuntes. Evitar revertir eliminando columnas con datos |
| 27 | Descartar exclusivamente la copia de prueba tras verificar el expediente y su restauración. No eliminar evidencias de un expediente real |

Para otro entorno se requiere una nueva decisión, respaldo restaurable de ese entorno, plan de conservación de escrituras posteriores, prueba de tiempos de recuperación y autorización explícita. No se preparó una reparación masiva del historial, despliegue ni cambio de registros productivos.
