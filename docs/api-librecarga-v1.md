# API privada de LibreCarga v1

La función Edge `librecarga` sirve exclusivamente a la función `librepaq-sync` de LibreCarga. El componente de LibrePaq usa la sesión de Supabase del contador para previsualizar y decidir. La API de servicio carece de una operación de aprobación.

## Activación por empresa

Las empresas nuevas y existentes comienzan con `companies.librecarga_enabled = false`. La migración de activación invalida los códigos y vínculos anteriores. Conserva el diario, los originales, las equivalencias y el historial. La lista normal de empresas incluye el indicador. Si falta o está desactivado, el menú principal y la paleta mantienen sus opciones habituales y la ruta directa no abre la bandeja.

El propietario o socio autorizado de la empresa activa elige **Configuración y Empresa → Integraciones → Activar LibreCarga**. La acción llama a `lc_set_enabled(p_company, true)` con la sesión del usuario. Un cambio ordinario de los datos de la empresa no permite activar el módulo. La activación permite vincular y por sí sola no envía documentos.

## Evidencia bancaria del piloto

Antes de transferir documentos, `GET /v1/document-capabilities` permite cotejar `company`, `org`, `rfc`, `cutoff` e indicador `suspended` del vínculo autenticado sin enviar el PDF. Las capacidades `bankStatements: 1` y `costCoverage: 1` identifican las versiones disponibles para estados y cobertura de costos, respectivamente. Ante incompatibilidad o suspensión, detén la transferencia y conserva el pendiente en origen.

El acuse de `POST /v1/status` incluye `bankCatalog: true` cuando el vínculo admite el piloto y ambos extremos están libres de suspensión técnica. Si falta la capacidad, conserva los pendientes en origen y comprueba versiones antes de enviar. La pausa contable se mantiene al compartir evidencia. Un enlace revocado, un RFC distinto, una organización ajena, la suspensión o una cuenta incompatible impiden la recepción. Estas rutas no generan propuestas de diario ni pólizas.

Para recepción documental comprueba también `bankDocuments: 1` en las capacidades y envía `x-lc-bank-mode: document` en `POST /v1/bank-preflight` y `POST /v1/bank-statements`. La primera ruta valida organización, empresa vinculada, fechas y cuenta del catálogo por identidad, banco, terminación y moneda. `ready: true` con `documentOnly: true` permite entregar el original aunque falte equivalencia. La comprobación se repite al recibirlo. Ante una incompatibilidad conserva el pendiente en origen.

La primera recepción fija la modalidad por empresa e identificador de estado. Una versión posterior conserva la modalidad del original, aun si el emisor cambia el encabezado. Los originales anteriores mantienen el flujo histórico con auxiliar y proyección de la lectura verificada. Los originales en modo documental guardan PDF, acuses y versiones sin proyectar líneas al recibir, generar pólizas ni tocar libros. El inicio de la vinculación es inclusivo. El permiso de consulta del historial de una empresa no concede facultades sobre otra organización ni sobre el expediente fiscal.

### Catálogo y equivalencias

`POST /v1/bank-accounts` recibe JSON `{org, accounts: [{bankId, bank, last4, currency}]}`. Usa UUID de organización y cuentas, 0 a 100 cuentas únicas, `BBVA` o `BASE`, cuatro dígitos de terminación y `MXN` o `USD`. El acuse es `{"accepted":true}`. Se reemplazan sólo sugerencias. El despacho elige por empresa una equivalencia `bank:<bankId>` a un auxiliar 102 afectable y exclusivo de igual divisa. Se protege la equivalencia usada por los estados recibidos.

El auxiliar asignado conserva empresa, moneda, grupo 102 de Activo y condición de cuenta afectable aunque todavía no existan pólizas. Puede renombrarse. Para crear una subcuenta elige otro padre. Si la equivalencia fue incorrecta y ningún original llegó a destino, corrígela en Configuración. Con evidencia recibida conserva el historial y solicita revisión del despacho.

### Estado, lectura y reintentos

`POST /v1/bank-statements` usa los campos comunes `org`, `bankId`, `id` (UUID estable del estado), `currency`, `from`, `to`, `support`, `version` y `status`. Las fechas son días ISO incluidos en la cobertura, con inicio igual o posterior al inicio del vínculo y una diferencia máxima de 92 días entre extremos. La huella tiene el formato `sha256:<64 caracteres hexadecimales en minúsculas>`.

| Versión y estado | Cuerpo de la solicitud | Efecto en LibrePaq |
|---|---|---|
| 1, `received` | `multipart/form-data`, exactamente `statement` con los campos comunes en texto JSON y `file` con PDF original de hasta 10 MiB. | Preautoriza la recepción, verifica estructura y huella, almacena en el contenedor privado `librecarga-bank` sin sobrescribir. Vuelve a validar el enlace al registrar el acuse. |
| 2 en adelante, `review` | JSON con `lines`. Omite `opening` o `closing` si no están disponibles. | Conserva la versión para consulta y mantiene las líneas fuera de conciliación. |
| 2 en adelante, `verified` | JSON con `lines`, `opening` y `closing`. | Exige apertura más suma de importes firmados igual a cierre. Habilita la revisión de movimientos sin aplicar cruces. |
| 2 en adelante, `withdrawn` | JSON con `lines: []`, sin saldos ni motivo. | Retiro definitivo de un borrador jamás verificado. Conserva los originales y acuses recibidos. Si el PDF nunca llegó, registra sólo el retiro sin exigir equivalencia. |

La lectura en JSON admite hasta 7,000,000 bytes y 5,000 renglones. Cada renglón contiene `{id,date,reference,description,amount,page}`. Se exige UUID único, día dentro del estado, referencia de hasta 512 caracteres, descripción de hasta 2,048, importe distinto de cero en unidades monetarias con hasta dos decimales y página desde 1. Un importe positivo representa abono bancario y uno negativo, cargo.

El acuse devuelve `{id,version,status,support,receivedAt}`. Repetir el envío idéntico devuelve el mismo acuse, incluso para una versión anterior. Las versiones conservan identidad, cuenta, divisa, fechas y huella. Son consecutivas salvo el retiro, que puede adelantar versiones aún pendientes. Tras el retiro usa un identificador nuevo para una sustitución. Si se interrumpe una respuesta, repite el mismo paquete antes de preparar otra versión.

| Código | Recuperación |
|---|---|
| `LC_BANK_CATALOG`, `LC_BANK_ACCOUNT`, `LC_BANK_CUTOFF` | Verifica catálogo, identidad de la cuenta y fecha de inicio. Comprueba además la equivalencia al incorporar o al entregar versiones del flujo histórico. |
| `LC_BANK_DUPLICATE`, `LC_BANK_OVERLAP` | Busca la huella, el estado anterior o la importación manual solapada. Detén los reenvíos automáticos de esa diferencia. |
| `LC_BANK_CONFLICT`, `LC_BANK_VERSION`, `LC_BANK_BALANCE` | Compara la versión aceptada, conserva su identidad y corrige la secuencia o la lectura en origen. |
| `LC_BANK_LOCKED`, `LC_BANK_MATCHED` | Conserva el estado anterior. El responsable del cierre o de la conciliación debe revisar la corrección. |

Los cruces humanos individuales y agrupados se protegen ante cambios en las líneas que los sustentan. Se aplican los permisos bancarios de la empresa para leer el original. Esto no habilita la carga al expediente fiscal. Véanse la [guía del despacho](conciliacion-2027.md) y la [guía de MCP](mcp-librepaq.md).

### Consulta e incorporación desde LibrePaq

`erp27_inbox_statements(p_company,p_year,p_month,p_id,p_version)` devuelve los acuses de la empresa y mes sin requerir auxiliar. Para consultar movimientos se indican juntos el identificador y la versión. `hasMapping` indica existencia de una equivalencia y `canImport` permite ofrecer la confirmación. El servidor revalida antes de escribir. `integrated` distingue lectura incorporada y `posted` cuenta renglones con vínculo a movimientos de pólizas aprobadas en Bancos.

Después de la confirmación del contador, `erp27_import_statement(p_company,p_id,p_version,p_support,p_account)` comprueba la empresa, identidad de origen, permisos vigentes, versión, huella, auxiliar y periodos. Devuelve `{company,id,version,support,accountId,count}`. La interfaz compara el acuse con la selección. Ante pérdida o contradicción de respuesta, actualiza primero el historial. La incorporación tampoco realiza cruces ni genera pólizas.

**Desactivar LibreCarga → Desactivar y desvincular** llama a `lc_set_enabled(p_company, false)`. Impide generar códigos, recibir movimientos y aprobar pendientes. La Bóveda conserva los originales ya contabilizados para usuarios con acceso. Volver a activar requiere una vinculación nueva. Para una interrupción temporal conviene pausar la sincronización en LibreCarga.

## Cruce histórico del contador

En **Integraciones → LibreCarga → Histórico**, elige el ejercicio activo, filtra por mes y resultado, o busca un UUID, una referencia o un folio de póliza. Los datos provienen de la última versión recibida por origen y de la Bóveda de la empresa. Una carga parcial también muestra documentos aún sin contraparte. El periodo corresponde a la fecha del origen y, para los registros exclusivos de Bóveda, a la fecha del CFDI.

- Una coincidencia por serie y folio exige verificar RFC, XML y UUID en LibreCarga y reprocesar. El candidato sigue apareciendo por separado en la Bóveda hasta confirmar su identidad. Los conteos representan registros del cruce y pueden incluir ambos lados de una misma operación.
- Antes de aprobar una baja, comprueba el estado registrado, la fecha de verificación y su evidencia. La papelera no acredita la cancelación. Una sustitución requiere la relación 04 con el UUID anterior y verificar que su baja y su reversión estén resueltas.
- La consulta autenticada `lc_history_report(p_company, p_year, p_month, p_filter, p_page, p_search)` admite mes 0 para todo el año, filtro `all` y páginas de 25 filas desde cero. Devuelve `counts` por resultado antes del filtro de categoría, `total` filtrado, `uniqueUuids` para los UUID fiscales distintos en el filtro y `rows` sin archivos. No consulta el SAT ni modifica la cola o el diario. Requiere el módulo habilitado y permiso contable del cliente.
- Si un UUID figura en varias fuentes, `activeUses` y `cancelledUses` cuentan todos los orígenes activos o de baja de la empresa para ese UUID, incluso de otros meses. Verifica la operación que sigue activa antes de decidir cualquier reversión.

## Supervisión técnica en LibrePaq

La pestaña **Administración → Integraciones** (`/admin?tab=integrations`) está disponible para el superadmin de nube fuera de Modo Soporte. Desde **Empresas → Inspeccionar → Ver integración con LibreCarga** se abre el expediente técnico. Hay que guardar o descartar las ediciones de cuota antes de cambiar de sección.

- El directorio muestra empresas habilitadas y vínculos con historial. La consulta autenticada `lc_admin_panel` admite empresa, búsqueda, estado y página de 20 resultados. Los indicadores corresponden al conjunto completo. El expediente muestra hasta 50 alertas y 50 intervenciones recientes. La información de origen corresponde al último contacto, que puede retrasarse un ciclo de cinco minutos.
- **Diagnóstico** comprueba los últimos datos recibidos. Si hay fallos, revisar en LibreCarga el envío y los reintentos. Los motivos contables, importes, archivos, códigos temporales y credenciales quedan fuera del panel.
- **Suspender recepción** interrumpe entregas nuevas. Escribir el motivo técnico de 8 a 240 caracteres y confirmar. Evitar datos fiscales y personales. El contador conserva la revisión y la aprobación de lo recibido. **Reanudar recepción** mantiene cualquier pausa del cliente o suspensión de LibreCarga. Los controles se registran en `lc_admin_action` con el identificador de solicitud y la revisión observada del vínculo.
- El panel agrupa los fallos de entrega, la discrepancia de RFC y la falta de contacto durante más de 15 minutos con sincronización activa. La recuperación se refleja al volver a evaluar la conexión. Las alertas permanecen en el historial sin avisos externos.
- `lc_support_session` registra el inicio y fin de soporte por usuario y sesión de Auth. Las sesiones en soporte carecen de acceso al panel técnico. Si se cerró la pestaña, se puede terminar la sesión desde la administración antes de continuar.
- Los roles de plataforma quedan excluidos de las decisiones empresariales de esta integración incluso si comparten membresía. Para gestionar vínculos, equivalencias o propuestas se utiliza la cuenta operativa del cliente. Las empresas independientes permanecen desactivadas por defecto.

Instalar en orden las migraciones 25 a 27 después de la serie inicial, antes de la función Edge y de ambas interfaces. La actualización requiere verificar que el receptor admita `/v1/status` antes de habilitar la versión nueva del emisor.

## Vinculación

1. Un propietario o socio con autorización `SOCIO` llama a `lc_issue_code(p_company)` en **Integraciones → LibreCarga**. El código tiene 32 caracteres hexadecimales, caduca a los diez minutos y sustituye cualquier código anterior de la empresa.
2. Un administrador de la organización activa captura el código y el corte en LibreCarga. La función de origen resuelve el RFC desde la configuración de la organización y genera 32 bytes aleatorios. Conserva la credencial en servidor. El cliente recibe el estado de la conexión.
3. LibrePaq compara el RFC normalizado y registra un único par organización/empresa. Consume el código en la misma transacción. Conserva el hash SHA-256 de la credencial. Un reintento de la misma vinculación tras perder el acuse recupera la misma empresa. Una autorización nueva tras revocar conserva organización, empresa, RFC y fecha de corte originales.
4. Cada invocación normal comprueba la conexión activa y el RFC actual. La desvinculación también funciona si cambió el RFC. El propietario puede revocar localmente por `lc_revoke`.

## Transporte

Ruta base `https://<proyecto-librepaq>.supabase.co/functions/v1/librecarga`. Requiere `Authorization: Bearer <credencial hexadecimal de 64 caracteres>` y JSON en POST, salvo el envío de originales en formato multipart. Usar TLS, sin redirecciones. El cliente de servicio tiene 12 segundos por solicitud. Las respuestas indican `Cache-Control: no-store`. El gateway permite que la función valide su propio encabezado. Las claves de servicio de los proyectos permanecen separadas.

| Método y ruta | Solicitud y respuesta |
| --- | --- |
| POST `/v1/connections` | Cuerpo con `org`, `code`, `rfc`, `cutoff`. Devuelve `company`. |
| POST `/v1/status` | Recibe `org`, `paused`, `suspended`, `queued`, `failed` y `lastSuccessAt` (ISO o nulo). Devuelve `suspended`, `pending`, `blocked` y `rejected`. El estado de suspensión corresponde al ERP que lo envía. La consulta también funciona en pausa. |
| GET `/v1/catalogs` | Devuelve `accounts`, `parties`, `segments` y `mappings` de la empresa vinculada. La función lee las páginas de PostgREST en orden. |
| POST `/v1/rep-xml` | Recibe un lote autorizado de REP emitidos y devuelve un acuse por UUID. Funciona con la integración contable pausada. |
| POST `/v1/events` | Cuerpo `BridgeEvent`. Devuelve `id`, `status`, `reason` y `poliza_id`. Un estado bloqueado es una recepción exitosa que requiere atención. HTTP 409 con `LC_SUSPENDED` conserva el evento y su presupuesto de reintentos hasta reanudar. |
| GET `/v1/events/{id}` | Recupera el acuse actual por UUID del evento, dentro de la empresa. |
| GET `/v1/changes?since=0` | Hasta 250 cambios en orden ascendente con `seq`, `event_id`, `status`, `reason`, `poliza_id`. El siguiente cursor es el último `seq` persistido por origen. Los cambios administrativos pueden carecer de evento. |
| POST `/v1/reconciliation` | `{"period":"2026-11-30"}` devuelve `cxc`, `cxp`, `banks`, `revenue`, `costs` en MXN. Para el auxiliar agregar `metric` con una de esas claves o `exceptions`, y `page` desde cero. Hay 50 filas y hasta una fila adicional que anuncia la siguiente página. |
| DELETE `/v1/connections/{id}` | Usar el identificador de empresa codificado para URL. Invalida el acceso y devuelve `revoked`. |

El servicio responde 400 por cuerpo o cursor inválido, 401/403 por autenticación o vinculación, 404 por un recurso ausente, 409 por conflicto de identidad o de vínculo, 413 por exceso de tamaño, 422 por evento inválido y 503 si una dependencia falla. El cuerpo de error contiene la clave `error`. Para una entrega incierta se repiten la identidad, versión e instantánea originales.

## Archivo de REP en la Bóveda

1. El usuario confirma de 1 a 10 UUID distintos de REP emitidos. En el perfil de escritura de LibrePaq, ejecutar `lp_autorizar_reps_librecarga` con `{"uuids":["<uuid>"],"confirmar":true}`. Sólo devuelve `referencia`, `uuids` y `vence`. La autorización dura hasta cinco minutos o hasta el vencimiento de la clave. Repetir la solicitud antes de usarla devuelve la misma referencia.
2. LibreCarga envía por el enlace autenticado `{"org":"<org>","referencia":"<referencia>","documentos":[{"uuid":"<uuid>","xml":"<original>"}]}`. El XML viaja directamente entre servidores. Los límites son 1 MiB por documento, 5 MiB de XML por lote y 7 000 000 bytes de JSON.
3. LibrePaq devuelve `{"resultados":[{"uuid":"<UUID>","estado":"archivado"}]}` en el orden recibido. El estado `existente` indica que ya había una copia compatible en esa empresa. Si se pierde la respuesta, repetir el mismo lote con la misma referencia, en el mismo orden y con los mismos XML. La referencia consumida sólo permite recuperar ese acuse mientras el vínculo, la clave y el acceso del actor sigan vigentes.

El receptor vuelve a verificar actor, empresa y vínculo en la transacción. Una suspensión o revocación impide el archivo. La pausa permanece intacta. Se admiten CFDI de pago 4.0 con Pagos 2.0 y timbre 1.1. Se verifica la identidad del XML y su coherencia con el desglose del parser del SAT. El archivo no comprueba en línea la vigencia ni certifica la firma.

Un error revierte todo el lote. Revisar `LC_REP_INPUT` para un XML o una lista inválidos, `LC_XML_CHANGED` por contenido distinto, `LC_XML_EXPIRED` para una autorización vencida sin consumir, `LC_REP_PERIOD` por cierre del periodo del pago y `LC_REP_QUOTA` por falta de cupo. Sólo las altas usan cupo. La descarga SAT y este canal comparten la clave de empresa y UUID. Nunca se sobrescribe el original, su estado ni sus vínculos. La operación no propone ni genera pólizas, no registra ingresos y no requiere reanudar envíos.

## Originales de proveedores extranjeros

Una compra o nota con UUID fiscal conserva el flujo de CFDI y su XML, aunque el proveedor esté registrado como extranjero. Reservar `foreign=true` para documentos extranjeros sin CFDI. Una entrega activa que mezcle ese indicador con UUID o XML recibe `LC_PDF_MISMATCH` y debe corregirse en origen.

Para una compra o nota de crédito de proveedor activa con `data.foreign=true`, enviar `POST /v1/events` como `multipart/form-data`. Incluir exactamente dos partes.

| Parte | Contenido |
| --- | --- |
| `event` | Texto JSON del `BridgeEvent`, hasta 512 KiB. `data.support` contiene `sha256:` seguido de los 64 dígitos hexadecimales en minúsculas del original. |
| `pdf` | Bytes originales con tipo `application/pdf`, hasta 10 MiB. El receptor ignora el nombre del archivo y comprueba cabecera, fin y SHA-256. |

El vínculo autenticado determina la organización y empresa. La función almacena el archivo en el bucket privado `librecarga-pdf` bajo `<org>/<sha256>.pdf`, sin sobrescritura. Un fallo entre Storage y la recepción puede dejar una copia sin asociar. Permanece privada y un reintento puede reutilizarla tras verificar su contenido. El emisor recupera el acuse por id antes de reenviar una instantánea. En el reenvío exige la misma huella.

Sin respaldo válido, enviar el evento JSON con diagnóstico y sin `support` para revisión. Un hash sin archivo se rechaza. Al adjuntar el original correcto se genera una versión nueva. Las cancelaciones usan JSON. Las propuestas carecen de impacto en el diario hasta la aprobación.

La sesión de un contador autorizado obtiene la clave de Storage mediante `lc_pdf(p_company, p_event)` para la propuesta o mediante `lc_pdf(p_company, p_document)` con el id del documento de Bóveda. Los parámetros opcionales se envían por nombre, uno a la vez. El cliente descarga con la sesión activa y comprueba la huella antes de entregar el PDF. Se conserva el acceso contable a originales ya archivados al pausar o revocar el envío.

El contador selecciona un proveedor con identificación fiscal y país. Para aprobar un gasto nuevo, el motor entrega `p_cfdi.third_party_id`, el folio de origen y una referencia interna `EXT-LC-` basada en empresa, clase, origen y versión. La RPC verifica proveedor, periodo, moneda, importe, duplicados y existencia del objeto, y asocia el documento extranjero sin XML a la póliza en la misma transacción.

## Evento y estados

[Contrato TypeScript](../supabase/functions/librecarga/contract.ts). El laboratorio comprueba igualdad byte a byte tras normalizar finales de línea con la copia en LibreCarga. Ejemplo sintético de aplicación de cobro.

```json
{
  "id": "75108b50-87bf-44c1-b656-604f4025cbe3",
  "org": "83380000-0000-4000-8000-000000000001",
  "source": "83380000-0000-4000-8000-000000000732",
  "version": 41,
  "kind": "receipt",
  "data": {
    "date": "2026-11-11",
    "state": "active",
    "reference": "PC724-BBVA-01",
    "amount": 58,
    "rate": 1,
    "currency": "MXN",
    "bankId": "83380000-0000-4000-8000-000000000731",
    "applications": [
      {
        "id": "83380000-0000-4000-8000-000000000723",
        "uuid": "FC112233-0000-4000-8000-000000000724",
        "amount": 58,
        "applied": 58,
        "currency": "MXN",
        "rate": 1
      }
    ]
  }
}
```

- El UUID de evento difiere del UUID fiscal. La clave de origen usa tipo y referencia estable dentro de la empresa. La versión es un entero creciente del outbox y puede tener huecos. Un UUID repetido con contenido distinto produce conflicto. Una versión atrasada se registra como `superseded`.
- `date` es una fecha de negocio ISO. `rate` indica MXN por unidad de moneda de origen. Las aplicaciones preservan importe en moneda de pago y monto aplicado en la moneda del documento. En traspasos viajan cuenta, importe y moneda del destino. Un tipo de cambio insuficiente impide calcular la póliza.
- Los CFDI conservan XML UTF-8, UUID y relaciones como `relatedUuid` y `replacesUuid`. El lector acepta archivos de hasta 5 MiB. Los conceptos, descuentos y bases fiscales provienen del XML. Los eventos de REP se procesan con el motor fiscal sin repetir banco ni cartera. El expediente se conserva en `allocations` y en `lc_shipments`. La paridad y el importe extranjero se guardan en las partidas y su moneda en `lc_foreign_currency`.
- Estados de origen `active`, `pending`, `cancelled`, `excluded`. Estados de bandeja `pending`, `blocked`, `rejected`, `superseded`, `approved` y `linked`. Un documento ya contabilizado y cotejado puede quedar ligado a la póliza anterior. Una diferencia de XML, moneda, importe o identidad requiere revisión.
- Cada versión conserva datos de origen, responsable de revisión, motivo, póliza previa y póliza resultante cuando existen. Los cambios alimentan `lc_changes`. El remitente debe controlar también las filas locales todavía sin acuse.

## Operación en LibrePaq

Aplicar, tras autorización del proyecto, las migraciones pendientes de la serie `20261227000001` a `20261227000024` en orden de archivo (la serie pasa de 15 a 17), antes de habilitar la nueva fuente de LibreCarga. La función Edge utiliza su propia configuración de Supabase. Antes de activar una empresa, revisar las cuentas afectables, terceros y segmentos activos de esa empresa.

Las equivalencias usan claves de banco, caja, tercero, concepto, función contable o segmento. Por ejemplo, `bank:<id>`, `party:customer:<id>`, `category:sale:<concepto>`, `role:receivable`, `segment:<embarque>` y `mode:Marítimo`. La vista sugiere claves a partir de los movimientos. Para PUE se requieren cuentas de enlace de cobranza o pago. Las líneas bancarias sin aplicación requieren cuentas por identificar. El contador controla que la fecha de reclasificación corresponda a la desvinculación de la cartola.

El contador inspecciona las partidas y el soporte, corrige equivalencias, vuelve a calcular y decide. La vista compara el cálculo presentado con el cálculo actual antes de autorizar. La RPC `lc_review` usa `auth.uid()`, bloquea el vínculo y el evento, comprueba periodo y delega la persistencia en `upsert_poliza_atomic`. El reverso usa las partidas originales. La contabilidad definitiva y el cierre permanecen en LibrePaq.

## Revisión de documentos y pagos

- Para una baja fiscal, `fiscalCancellationConfirmed` acredita la confirmación de origen junto con `cancelledOn`. Se cotejan empresa, documento, origen, tercero e importe. Una baja operativa por sí sola no confirma una cancelación del SAT. Una póliza revertida no sirve como vínculo vigente.
- El reenvío del mismo evento devuelve su acuse. Una versión posterior de la baja vuelve a cotejar el CFDI y la reversión anterior aunque la Bóveda ya indique `CANCELADO`. Una discrepancia devuelve `blocked` sin generar otro asiento.
- Un cambio de expediente conserva la ficha y el identificador de la compra extranjera. La versión aprobada resuelve el PDF vigente y las anteriores conservan acceso por evento. La baja se distingue por la póliza inversa sin modificar el estado del SAT.
- Una cuenta bancaria abierta desde el corte toma como fecha efectiva el inicio de su saldo. El contador coteja el saldo de la víspera y aprueba únicamente la diferencia.
- En pagos a proveedores, `supplierBatch.id` identifica la transferencia. Cada elemento de `supplierBatch.applications` incluye el pago en `id`, el UUID de la factura y sus importes. Elegir un REP agrupado sólo si acredita todas las aplicaciones. Los REP individuales siguen disponibles. Un cambio posterior requiere revisar el grupo.
- En parcialidades, `applications[].appliedMxn` puede expresar la disminución del saldo documental al centavo. Para un residuo se requiere `role:rounding`, cuenta de resultados en pesos separada de banco, cartera y diferencial cambiario.
- Los cierres sin pago cuentan con un identificador de autorización `cxp:<uuid>` en `support`. La contrapartida `role:adjustment` y la cuenta de proveedor deben ser distintas de banco y caja.

## Fechas, divisas y liquidaciones

- `date` conserva la fecha de origen. El REP emitido usa `paymentOn` como fecha mínima del pago acreditado. Si falta, se toma la del REP. Provisiones y reclasificaciones respetan la fecha económica de origen. Para la cartola se usa la posterior entre `date` y `reclassifiedOn`. Las bajas usan `cancelledOn` junto con las fechas originales. Una baja de pago sin fecha verificable requiere reproceso.
- `bankCurrency`, `bankAmount` y `bankRate` describen la salida o entrada comprobada en la cuenta cuando difiere de la moneda del pago. `advanceRate` conserva la paridad del anticipo. `advanceMxn` da el importe en libros de la baja parcial si la diferencia entre saldos redondeados difiere de multiplicar la parcialidad por la paridad. `appliedMxn` corresponde a la deuda.
- Para `commission_payment` por transferencia, `support` guarda `bank:<id de cartola>` y `bankId` la cuenta. El contador aprueba primero el cargo bancario contra `role:unapplied_payment` y después el pago de la comisión contra `role:commission_payable`. La segunda póliza liquida el pasivo y acredita la cuenta transitoria. Se cotejan empresa, referencia, fecha, importe, cuenta, moneda y póliza vigente. Otra comisión no puede consumir el mismo cargo.
- Las cuentas PUE de `clearing:receipt` y `clearing:payment` deben ser distintas de los bancos y la caja. El método declarado debe coincidir con el XML y el CFDI existente. Una sustitución requiere la relación 04 con el UUID informado.
- La conciliación de excepciones consulta la última versión vigente de cada origen en la empresa. El historial conserva los motivos de rechazo ya atendidos.

## Integridad tras la revisión

- Una revinculación exige el corte registrado. Ante un 409 `LC_CUTOFF_MISMATCH`, recuperar el corte previo. El intento rechazado no consume el código. Las bajas de anticipos y traspasos requieren `cancelledOn`.
- `amount` conserva la deuda bruta. Cuando hay cargos de terceros, los importes de `allocations` se expresan sobre la base económica neta que se distribuye. Se omiten las fracciones que redondean a cero. Una compra extranjera sin UUID cuya base difiere del total requiere revisión antes de reconocer el costo.
- Al recibir una apertura documental se guarda el auxiliar con el saldo confirmado. Si cambia, `LC_OPENING_CHANGED` exige volver a cotejarlo. El auxiliar en divisa debe incluir `monedaOrigen`, `tipoCambio`, `cargoMe` y `abonoMe`. El tránsito PUE forma parte de la cartera pendiente de aplicación.
- El contador puede cambiar exclusivamente el concepto con `lc_change_concept(p_company, p_poliza, p_previous, p_concept)` en periodo abierto. Repetir el mismo texto es idempotente. Una modificación concurrente incompatible devuelve `LC_CONCEPT_CHANGED`. Esta RPC autenticada de LibrePaq deja una entrada en `lc_concept_log` y conserva movimientos, aprobador, embarques y moneda.
- Ante `LC_JOURNAL_LINKED`, corregir en el sistema de origen y revisar la nueva versión. `LC_COMMISSION_STILL_APPLIED` exige resolver la liquidación antes de retirar el cargo. `LC_SUPPLIER_ACCOUNT_CHANGED` exige cotejar el auxiliar de la factura extranjera.

## Validación

`node scripts/test-librecarga-local.mjs` corre Bun con la ruta de compatibilidad de CI servida en loopback. Devuelve PGRST202 para las RPC ausentes de la prueba heredada. Las pruebas integrales invocan el PostgREST y el motor reales del laboratorio independiente. Las pruebas SQL están en [librecarga-recepcion.sql](../supabase/tests/librecarga-recepcion.sql). Desde el directorio hermano LibreCarga, el procedimiento completo se ejecuta con `node scripts/puente/local-evidence.mjs --run --direct` después de preparar el entorno según su README.

Después de la prueba integral, ejecutar desde LibreCarga `node scripts/puente/browser/run.mjs --run`, `node scripts/puente/browser/cutoffs.mjs` y `node scripts/puente/regresion19/run.mjs`. El último incluye controles de fecha, cuentas, aislamiento, idempotencia y navegación por teclado.

Para reproducir A01–A17, ejecutar `node scripts/puente/regresion17/run.mjs` desde el árbol de LibreCarga con ambos servicios locales y la demo preparada. El recorrido usa una empresa desechable y deja su conexión en pausa.

### CI independiente de LibrePaq

El workflow de PR comprueba la Edge de LibreCarga con Deno y ejecuta las pruebas de Bun contra un servidor simulado en 127.0.0.1. El trabajo **LibreCarga · PostgreSQL 17** aplica las migraciones en un contenedor temporal sin acceso a la red y exige que las pruebas `supabase/tests/librecarga-*.sql` terminen con `ROLLBACK`. Para repetir las verificaciones desde LibrePaq, usa las dependencias de `bun.lock`, Node, Deno, Docker local y `xmllint` para los XSD.

```sh
node scripts/test-librecarga-local.mjs
deno test --no-config --node-modules-dir=none --sanitize-ops --sanitize-resources supabase/functions/librecarga
node scripts/ci/librecarga-sql.mjs
```

El entorno SQL independiente incluye las funciones de identidad y las tablas de Storage que necesitan las pruebas. Las adaptaciones históricas para una base vacía están centralizadas en `scripts/ci/librecarga-history.mjs`. La prueba HTTP con GoTrue, Storage y las dos Edge se ejecuta desde el workflow manual **LibreCarga y LibrePaq · integración aislada** de LibreCarga. Ambos repositorios deben contener la integración en los commits elegidos.

## Recuperación y cotejo de auxiliares en v1

Las migraciones de LibrePaq `20261227000022` a `20261227000024` y de LibreCarga `0172` a `0174` se instalan en orden sobre la ronda anterior. Mantener la sincronización en pausa hasta validar ambos extremos. Las empresas sin integración siguen deshabilitadas.

En `POST /v1/events` se admiten dos campos opcionales.

| Campo | Uso |
|---|---|
| `recoveryId` | UUID generado en LibreCarga al volver a vincular una organización revocada. Identifica el ciclo de relectura. El token del vínculo sigue siendo obligatorio. La identidad y la versión del evento conservan su función de deduplicación. |
| `data.priorMovement` | Copia del alta activa de un anticipo o traspaso cancelado en otro mes, sin XML ni otra copia anidada. Se cotejan los datos del original con la baja. El origen `prior:` se reserva a LibrePaq. |

La revinculación invalida propuestas pendientes de la sesión anterior. Un evento obsoleto no se puede aprobar. Si la baja llega sin una póliza vigente, con evidencia suficiente y periodos abiertos, se revisa primero el alta y después la reversión. El acuse de la baja queda en `blocked` hasta aprobar el alta vinculada. La evidencia insuficiente o un periodo cerrado exigen revisión. Si se restaura una versión idéntica a la póliza vigente, se responde `linked` sin generar asientos adicionales.

La vista previa de LibrePaq consulta la RPC interna `lc_review_context(p_company, p_event)` con la identidad del contador. Según el evento, recibe el auxiliar del anticipo, el nominal previo del banco o una lista de auxiliares en el orden de las aplicaciones. Al aprobar, `lc_review` comprueba de nuevo empresa, vínculo y saldos dentro de la misma transacción. El contador debe separar bancos con un auxiliar compartido y resolver los RFC ambiguos con una equivalencia explícita. Los REP recibidos se ofrecen cuando están vigentes y disponibles.

En la acción `status` de la función `librepaq-sync` de LibreCarga, `page` pagina movimientos y `historyPage` pagina el historial. Ambos índices comienzan en cero y cada página contiene hasta 50 filas.

Ejecutar `node scripts/puente/regresion15/run.mjs` en el árbol hermano de LibreCarga después de A01–A17. La matriz y los límites están en `docs/librepaq/regresion-15.md` de ese repositorio.

## Reclasificación de gastos

En Integraciones → LibreCarga → Reclasificación, el contador del cliente puede revisar la cuenta de honorarios 601-01-003. El listado está disponible en empresas habilitadas con vínculo activo. Una línea representa una partida y una póliza puede tener varias. La lectura, las sugerencias y el guardado de reglas no generan asientos.

1. Filtra por ejercicio, mes, estado o texto. Comprueba UUID, proveedor, fecha fiscal, fecha de póliza, importe y todos los conceptos del XML. El texto es un indicio. Verifica el contrato y el reparto del embarque.
2. Para definir una regla usa la empresa, tipo de compra, vigencia y criterios de concepto, RFC o segmento. Elige una cuenta de costos o gastos afectable en MXN. Una nueva versión sustituye a la anterior para futuras revisiones. Resuelve coincidencias contradictorias antes de continuar.
3. Selecciona hasta 25 partidas de la página. Comprueba el cargo, el abono y el efecto mensual. Registra el motivo y aprueba. El ajuste afecta al periodo original. Conserva el diario anterior, sus impuestos, bancos y auxiliares.
4. Si cambia la evidencia o la versión, vuelve a consultar. Ante una interrupción, revisa el filtro Con ajuste antes de repetir la operación. Para corregir un ajuste, identifica su folio, indica el motivo de la reversión y confirma. Si llega una baja posterior, revierte primero el ajuste y revisa la cancelación por separado. Un periodo bloqueado requiere intervención del responsable del cierre.

Las compras con baja o sustitución, notas históricas sin linaje, partidas con conceptos diferentes, gastos de terceros y operaciones de divisas detectadas requieren aclaración fuera del ajuste directo. El módulo no resuelve diferencias fiscales ni modifica el estado SAT. Para compras nuevas, el puente conserva las equivalencias explícitas. Reparte por concepto únicamente si cuenta con evidencia suficiente y exige que las notas con regla coincidan con el concepto, cuenta, segmento y embarque originales.

### RPC internas de LibrePaq

| Operación | Contrato |
|---|---|
| `lc_reclass_report` | Empresa, ejercicio, mes (0 para año), página desde cero, búsqueda y filtro. Devuelve totales, filas con huella, diagnóstico y reglas vigentes o desactivadas. |
| `lc_reclass_rules` y `lc_reclass_rule` | Consultar las últimas versiones o registrar una nueva. Al editar envía identificador y versión leída. |
| `lc_reclass_apply` | Lista de identificadores de partida, huella, cuenta destino, motivo y, cuando corresponda, identificador y versión de la regla. Una partida inválida cancela el lote completo. |
| `lc_reclass_reverse` | Identificador de ajuste y motivo. Una repetición devuelve el mismo diario de reversión. |
| `lc_review` | Las propuestas nuevas que usan reglas identifican las versiones en `reclassRules` de la cabecera y en `reclassRule` de cada partida afectada. |

Estas operaciones usan la identidad autenticada del contador en LibrePaq. No amplían la API de entrega entre ERP. La migración `20261229000010` debe instalarse antes de usar esta interfaz. La regresión de base de datos está en `supabase/tests/librecarga-reclasificacion.sql`.
