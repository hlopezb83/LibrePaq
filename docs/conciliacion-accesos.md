# LibrePaq · Tablas fiscales, funciones heredadas y autorizaciones

> Actualización del ensayo 41–43. Se recuperaron cinco de las catorce firmas apartadas. Consultar la [revisión de integraciones](conciliacion-compatibilidad.md) antes de interpretar las decisiones históricas.

**Estado propuesto para pruebas. Publicación detenida.** Esta revisión continúa la [primera etapa](conciliacion-esquema.md) desde 1df3fdf. Las migraciones 37–40 se probaron en contenedores sin puertos, montajes ni salida a internet. La referencia de la réplica fue una consulta de solo lectura a definiciones y privilegios. No se copiaron contribuyentes ni se corrigieron registros productivos.

## Decisiones de esquema

| Tabla | Diferencia y consumidor | Contrato ensayado |
|---|---|---|
| `fiel_credentials` | Git aceptaba versión nula, la réplica asignaba plaintext y TypeScript esperaba un número. La Edge sat-soap-sync indica aes-256-gcm-v1 | Versión textual explícita y llave marcada como presente con el formato que escribe la Edge. La revisión previa detectó registros heredados. La 37 en desarrollo exige este formato al guardar o renovar credenciales. Los cambios exclusivos de calendario se permiten sin verificar ni alterar el material anterior. Revisar cada excepción por separado con el titular antes de sustituir credenciales. Este control valida el formato, no la autenticidad criptográfica. El cliente deja de conservar estados remotos si pierde el acceso |
| `poliza_pedimentos` | Predeterminados incompatibles MXN y USD, país USA implícito, campos opcionales y precisión 14,6 frente a 10,4 | Informar fecha, ejercicio, aduana, patente, número, moneda, país y tipo de cambio. Ampliar a numeric(14,6) en la réplica. No asignar una divisa ni un tipo de cambio de oficio. Una prueba de restauración preserva EUR, ESP y 21.123456 |
| `third_parties` | La réplica admitía porcentajes con decimales y nulos. Git exigía enteros. El cliente y la restauración redondeaban. El esquema de respaldo admitía solo tres de siete códigos | Usar numeric obligatorio entre 0 y 100, conservar 37.625 y cero, región, clasificación de IVA y los códigos 02, 03, 06, 07, 08, 85 y 87 del contrato de la aplicación. La omisión en un respaldo histórico conserva el valor predeterminado 100. Confirmar con contabilidad |
| `user_profiles` | Git permitía correo nulo y la réplica admitía nulos en creación, estado y privilegio de administrador | Cuatro columnas obligatorias. No completar identidades, activarlas ni elevar privilegios. Un perfil faltante, suspendido o sin estado ACTIVO no obtiene privilegios de plataforma. La Edge detiene la solicitud si la consulta de perfil falla |

Las filas que incumplan las condiciones detendrán la migración. No se cuantificaron en producción. Se conserva la configuración histórica de excepciones por correo para perfiles activos. Revisar con el titular de la plataforma esas excepciones, los permisos de metadata de Auth y el acceso de recuperación antes de considerar un cambio de identidad. Probar también el alta de usuarios sin correo si ese método debe seguir admitiéndose.

## Las 15 firmas exclusivas de la réplica

Se revisaron el cliente en src, Edge, el esquema declarativo, el código del puente, las políticas, las referencias en cuerpos de funciones y pg_depend. No se encontró invocación directa de estas 15 firmas en el cliente actual de LibrePaq. La coincidencia en el esquema declarativo del cierre anual corresponde a la firma de cinco argumentos. En LibreCarga aparece un homónimo de is_org_member con **un** argumento, de un proyecto distinto. La búsqueda estática no acredita ausencia de integraciones externas, SQL construido dinámicamente, automatizaciones ni versiones antiguas.

La columna de acceso describe **EXECUTE antes de la corrección**. A equivale a anon, U a authenticated y S a service_role. El permiso de invocar una función por sí solo no demuestra que su lógica permita completar una operación.

| Función | Antes | Dependencia, finalidad y decisión de laboratorio |
|---|---|---|
| accept_organization_invitation(text) | U S | Actualizaba invitaciones y miembros del modelo de organización. Revisar invitaciones pendientes frente al flujo workspace-invites |
| admin_delete_company_cascade(text) | S | Borrado administrativo por empresa llamado desde el borrado de despacho. No se ejecutó. Confirmar procesos operativos de baja |
| admin_delete_workspace_data(text) | S | Borrado de despacho ligado al anterior. No se ejecutó. Exigir responsable, retención y procedimiento de baja antes de retirar |
| assert_period_unlocked(text, integer, integer) | A U S | Invocada por las tres rutas antiguas de pólizas. Se conservan los controles de periodo del flujo vigente |
| close_year_poliza_atomic(text, integer, jsonb, jsonb, boolean, jsonb, jsonb) | U S | Variante de siete argumentos y movimientos USD. Se conserva la función de cinco y el cliente utiliza erp_close_year. Acreditar el tratamiento USD antes de retirar esa variante del servicio |
| create_organization_for_company(text × 5) | U S | Alta de organización y membresía antiguas. La nueva alta utiliza el disparador de perfiles y el despacho |
| create_poliza_atomic(jsonb, jsonb, text) | A U S | Invocada por la variante de cierre de siete parámetros. No redirigir automáticamente clientes antiguos |
| import_sat_69b_batch(jsonb) | U S | Conversión de estados diferente al servicio y al disparador actuales del padrón. Mantener una ruta de carga revisada |
| is_org_member(text, text) | U S | Consulta los miembros históricos y role_rank. Tenía 16 dependencias de política y servía a user_has_company_access |
| rls_auto_enable() | S | Disparador de evento de la plataforma, ligado a ensure_rls. Se mantiene en public de la réplica sin cambios. Los esquemas exportados por separado no incluyen automáticamente el evento |
| role_rank(text) | A U S | Jerarquía interna de is_org_member. El modelo de despacho conserva su propia evaluación |
| update_poliza_atomic(text, jsonb, jsonb) | U S | Edición anterior con enlaces bancarios y CFDI. Inventariar integraciones antes de sustituirla |
| upsert_demo_fiel_credentials(text × 8) | U S | Ruta de demostración dependiente de user_has_company_access. Mantener separada del almacenamiento de llaves de la Edge |
| user_can_write_company(text, boolean) | U S | Delegaba en el modelo histórico de acceso. Confirmar consumidores externos |
| user_has_company_access(text, text) | U S | Consulta propietario y organización histórica. Tenía 76 dependencias de política, además de llamadas desde funciones antiguas |

Los conteos de dependencias se solapan. El paso 38 retira únicamente reglas identificadas contra dos huellas de catálogo cerradas. El paso 39 verifica firmas completas, privilegios, propietarios, definiciones, referencias restantes y el evento de plataforma. En la réplica traslada 14 definiciones a `erp_legacy`, fuera de la API y sin ejecución para los cuatro roles comprobados, incluido authenticator. En Git, donde esas firmas faltan, no las crea. **Es un archivo en bloque.** Los cuerpos pueden referirse a public y no deben invocarse ni rehabilitarse individualmente. Se verificaron las 14 definiciones restauradas contra la fuente, normalizando el nombre de esquema de la declaración y los saltos de línea.

## Políticas y acceso efectivo

* La réplica tenía 86 nombres exclusivos. De ellos, 57 ya estaban limitados a postgres, 12 correspondían a organizaciones, miembros e invitaciones, 6 a bitácora e historia fiscal, 4 a avisos, 4 al padrón y 3 a perfiles. Git tenía tres nombres exclusivos de perfiles. En ambos se reconstruyen las dos reglas necesarias para alta y actualización. La administración conserva su política específica.
* La lectura de organizaciones comparaba workspace_id con el identificador de la propia membresía. Ahora se compara contra organizations.id y se exige membresía activa. Una membresía antigua de organización por sí sola no concede acceso a la empresa ni a e.firma.
* Se eliminan las rutas de acceso anónimo a los cuatro recursos administrativos revisados y la escritura directa del usuario normal sobre el padrón. Los avisos respetan inicio, vencimiento y actividad. Las cuentas suspendidas quedan sin lectura de avisos ni padrón. El padrón y los avisos generales siguen disponibles para otras cuentas activas sin asignación de empresa.
* La lectura directa de metadatos de e.firma exige un perfil de despacho con permiso efectivo de auxiliar o superior y sin sesión de soporte. Las columnas privadas no se conceden al cliente. Las credenciales técnicas de servicio del servidor conservan su acceso operativo. Esta comprobación no certifica por sí sola todos los servicios privilegiados.

| Perfil ficticio | Metadatos e.firma de empresa 1 | Empresa 2 | Cierre de empresa 1 | Expediente 27 de empresa 1 |
|---|---|---|---|---|
| Propietario, socio, contador | Sí | Sí | Sí | Consulta, carga y facultad de aprobar |
| Auxiliar | Sí | Sí | No | Consulta y carga |
| Contador limitado a auxiliar en empresa 1 | Sí | No | No | Consulta y carga |
| Contador restringido a empresa 2 | No | Sí | No | No |
| Cliente, cliente con excepción, socio reducido a lectura | No | No | No | No |
| Administración, soporte, facturación de plataforma y sesión de asistencia | No | No | No | No |
| Suspendido, revocado, invitado, tercero y anónimo | No | No | No | No |
| Servicio de servidor | Sí | Sí | No por la operación probada | No por la operación probada |

## Cómo repetir las pruebas

Desde la raíz de LibrePaq con Docker local y las cinco imágenes ya instaladas que declara [erp-api-local.mjs](../scripts/ci/erp-api-local.mjs). El ejecutor rechaza destinos Docker remotos, no descarga imágenes, crea claves efímeras y retira los contenedores. La prueba SQL en el flujo de integración existente incluye la nueva suite. La prueba HTTP completa se ejecuta localmente por separado.

```powershell
node scripts/ci/erp-install.mjs
node scripts/ci/librecarga-sql.mjs
node scripts/ci/erp-api-local.mjs
$env:VITE_SUPABASE_URL='https://ci-mock.supabase.co'
$env:VITE_SUPABASE_ANON_KEY='ci-mock-anon-key-for-unit-tests-only'
bun test tests/erp-accesos-fiscales.test.ts
```

El último comando requiere la configuración ficticia de la suite de cliente. Para toda la suite usar la configuración de CI sin secretos. El ejecutor HTTP instala la rama actual y verifica 17 sesiones más anónimo y servicio. El ensayo de expediente se hace por separado en copias descartables con la propuesta 27 y la opción `--access --dossier` del cliente de roles. Los documentos del ensayo son sintéticos.

Para restaurar una réplica con el archivo de funciones, cubrir **auth, storage, public y erp_legacy**. Verificar que se conserva el propietario de la base. El script [erp-recover-local.sql](../scripts/ci/erp-recover-local.sql) es exclusivo del clon local lp40_restored. Verifica las precondiciones, repone el evento ausente cuando corresponde y prueba con una tabla transitoria que la seguridad por fila se activa. No ejecutar como migración de producto.

## Condiciones antes de liberar

Conservar la versión previa y detener cada transacción si cambia la huella, falta una referencia o hay registros incompatibles. Recuperar una copia separada del punto previo si una fase ya terminó. Comprobar los permisos y la integridad de las tablas antes de cambiar tráfico. No restaurar permisos antiguos de forma automática. No hay autorización de despliegue ni respaldo de producción en este trabajo.

Faltan validación de datos históricos y tiempos de bloqueo, revisión de clientes externos, continuidad de administración, flujo anual en USD y aceptación del despacho para los cambios de acceso y los criterios de terceros. Las diferencias de otras funciones compartidas, índices y restricciones siguen sujetas a revisión. El comparador estricto debe seguir señalándolas.
