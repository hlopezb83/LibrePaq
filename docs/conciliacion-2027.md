# LibrePaq · Guía del despacho para conciliar un mes

**Una carga por cuenta y periodo.** Tesorería sube el PDF original a LibreCarga. En LibrePaq, el despacho verifica la recepción, concilia y decide qué registrar. La entrega del PDF conserva la pausa contable. Tampoco crea una póliza, reconoce un ingreso ni determina una deducción.

## 1. Preparar la empresa y sus cuentas

1. Comprueba nombre y RFC. En **Integraciones → LibreCarga → Configuración** verifica el vínculo. El **inicio de la integración** incluye ese día. Para revisar lo disponible de Elogistix se solicitó el 1 de enero de 2026. En **Conciliación**, la fecha de corte indica el último día de la comparación. Cambiarla sólo cambia la consulta.
2. Anota la **última comunicación**. Los conteos de pendientes y errores corresponden a esa hora. La pausa alcanza los envíos contables. Una suspensión técnica detiene también catálogo y PDF. El responsable de LibreCarga revisa la cola y sus reintentos. Evita reactivar envíos para obtener un PDF.
3. En **Equivalencias bancarias → Actualizar catálogo** coteja banco, terminación y divisa con el original. Controla cada cuenta por separado, incluso si hay dos del mismo banco en pesos. Para recibir documentos nuevos basta un banco válido en el catálogo de la empresa vinculada. Si dos cuentas comparten banco, terminación y moneda, solicita una aclaración a Tesorería.
4. Para incorporar movimientos, asigna un auxiliar afectable exclusivo del grupo 102, de naturaleza deudora y de la misma moneda. Evita las cuentas genéricas del catálogo histórico. Si el padrón está activo, verifica que la acreditación cubra todas las fechas. Pulsa **Guardar equivalencia bancaria**. Si falta el auxiliar, descarta que ya exista con otro nombre antes de solicitar el alta. Revisa las asignaciones equivocadas con el despacho sin borrar el historial.

| Persona | Alcance del piloto en LibrePaq |
|---|---|
| Titular del despacho verificado | Administra la acreditación por cliente. Puede configurar equivalencias, dictaminar y usar MCP cuando tiene acceso contable y vínculo activo. |
| Socio o contador asignado | Revisa Bancos. La acreditación vigente del despacho para el cliente habilita equivalencias bancarias, dictamen y MCP. |
| Auxiliar asignado con permiso bancario | Consulta el PDF y confirma cruces según sus atribuciones. La autorización documental para anexar al expediente fiscal es independiente. El dictamen y MCP requieren perfil contable acreditado. |
| Cliente de lectura, invitado, cuenta suspendida, personal ajeno o soporte técnico | Sin acceso a los originales del piloto, confirmación bancaria, carga fiscal ni MCP por ese perfil. |

Al dar de baja a alguien, revisa tanto la autorización del despacho como la membresía y el acceso a la empresa. Retirar la autorización fiscal por sí solo conserva los permisos bancarios ordinarios del miembro que siga asignado.

## 2. Revisar el estado de cuenta

En LibrePaq abre **Integraciones → LibreCarga → Estados bancarios**. Elige **Mes de consulta** y pulsa **Actualizar recepción**. Este filtro conserva el periodo contable de la empresa. Compara el acuse con el de Tesorería. El personal con acceso bancario también puede usar **Bancos y declaración → Conciliación → Consultar originales de LibreCarga sin elegir auxiliar** para consultar los mismos documentos en modo lectura.

**Ver PDF original** comprueba la huella y permite abrir o descargar el archivo. **Consultar versión** cambia el acuse, los saldos y los movimientos que se muestran. **Descargar acuse** y **Descargar movimientos** guardan el detalle en JSON. La consulta abarca los estados de esa empresa que cubren algún día del mes elegido. Si el documento abarca varios meses, revisa el intervalo completo antes de incorporarlo una sola vez.

| Lo que aparece | Siguiente paso |
|---|---|
| Sin acuse | Comprueba empresa, cuenta, periodo, última comunicación y entrega en LibreCarga. Ante una interrupción, recupera allí el mismo envío. Evita cargar otro PDF o CSV. |
| PDF recibido | Abre **Ver PDF original** y coteja titular, terminación, moneda y páginas. La lectura aún está pendiente. |
| Revisar en LibreCarga | Avisa a Tesorería. Debe comparar la lectura con el PDF y corregir en origen. Las líneas pendientes quedan fuera de la conciliación. |
| Lectura verificada | Comprueba **Ver movimientos** contra el PDF, incluyendo página, fecha, referencia, signo e importe. Si falta equivalencia, **Revisar equivalencias** lleva a la configuración de LibrePaq. |
| Retirado en LibreCarga | Tesorería corrigió una carga antes de comprobar cifras. Conserva las versiones recibidas para consulta. Revisa con Tesorería el motivo y el acuse del estado correcto. Si el retiro llegó antes del original, el despacho sólo acusa el retiro y no recibe el PDF. |
| Duplicado, periodo solapado o diferencia de huella | Detente. Localiza el estado o importación manual anterior, conserva ambos comprobantes y solicita el cotejo. Evita una segunda carga o borrar la evidencia para forzar el envío. |

Lleva un control por banco, terminación, divisa y mes. Registra versión, páginas, número de movimientos, apertura, abonos, cargos, cierre, diferencias, responsable y fecha de revisión. Verifica **saldo inicial + abonos − cargos = saldo final** y compara con el cierre bancario anterior. Después contrasta el auxiliar de LibreCarga cuando exista y los libros de LibrePaq. Conserva la diferencia inicial para investigarla. Distingue un mes sin movimientos comprobado de un PDF faltante.

### Qué significa cada estado

- **Recibido** confirma la entrega documental. La verificación de la lectura por sí sola deja la nueva versión fuera de conciliación.
- **Por conciliar** indica que la lectura ya se incorporó y hay renglones sin vínculo comprobado a pólizas aprobadas. El contador de vínculos incluye los comprobados en Bancos. Si el año procede de un traslado, revisa también el diario de apertura correspondiente.
- **Contabilizado** indica que cada renglón tiene un vínculo con una póliza aprobada. Todavía hay que comprobar saldos, diferencias y tratamiento fiscal. **Sin movimientos** identifica una lectura incorporada sin renglones.

### Incorporar una lectura verificada

Con el titular o un contador acreditado, abre la versión vigente y pulsa **Incorporar a conciliación**. Verifica el banco, terminación, moneda, intervalo, versión y auxiliar. Marca **Confirmo el auxiliar y la versión** y pulsa **Confirmar incorporación**. LibrePaq vuelve a comprobar permisos, vigencia, destino, candados y solapamientos. La incorporación deja los cruces y las pólizas para revisión posterior. Si falta respuesta, actualiza la recepción y comprueba el resultado antes de volver a intentarlo.

**Versiones anteriores y alcance del vínculo.** Cada original conserva la modalidad con que llegó. Los documentos recibidos por la ruta anterior mantienen su equivalencia y el tratamiento anterior de las lecturas verificadas. Evita incorporarlos otra vez. La nueva recepción documental exige confirmación para cada versión verificada vigente. Si llega una corrección, compara los cambios y revisa los cruces previos. El sistema puede bloquear cruces o sustituciones hasta resolver la diferencia. La nueva consulta conserva el historial de la empresa. La incorporación requiere el vínculo activo con la organización que envió el original, el RFC correcto y fechas admitidas desde el inicio del vínculo. Una nueva vinculación no autoriza documentos de otra organización.

## 3. Conciliar sin duplicar

Abre **Bancos y declaración → Conciliación**. Selecciona ejercicio, mes y auxiliar. En **Estados de cuenta de LibreCarga** comprueba la versión asociada.

- Abre **Revisar coincidencias**. Compara la línea con una póliza aprobada. Confirma en lote sólo cruces únicos en ambos sentidos, de igual fecha, importe, sentido y referencia presente. Si cambia la fecha hasta tres días o la referencia exige revisión, coteja el soporte e indica el motivo individual. Una correspondencia de varias partidas requiere revisión aparte.
- **USD.** Contrasta el nominal con la partida en moneda extranjera y el tipo de cambio documentado de la operación. Por ejemplo, USD 50.01 a 20.00 corresponden a MXN 1,000.20. Si no coincide al centavo, verifica la paridad, la póliza y el desglose. Separa comisiones y diferencias cambiarias. Registra una póliza faltante en **Pólizas** y comprueba su aprobación antes de volver a buscar el cruce. Usa **Libro Mayor** para consultar pesos y el estado para dólares. La cédula, la creación rápida desde el renglón y los cruces agrupados heredados en pesos quedan fuera del flujo USD del piloto.
- **Entrada.** Comprueba si liquida una factura, es un anticipo, traspaso, préstamo, aportación u otra operación. Si es cobro, coteja aplicación, saldo, factura y complemento de pago cuando corresponda. Coordina con Tesorería antes de volver a registrar lo que ya existe.
- **Salida.** Identifica primero costo, gasto, anticipo, activo, préstamo, traspaso, operación de terceros u otra naturaleza. Solicita CFDI, invoice extranjera o soporte aplicable. La ausencia de CFDI por sí sola deja la evaluación fiscal abierta.
- **Histórico anterior a LibreCarga.** Conserva la evidencia bancaria en origen. Busca en LibrePaq el registro inicial y el pago, aunque caigan en distintos meses. Vincula el pago posterior a la póliza que corresponda y comprueba el saldo. Evita crear un embarque ficticio o registrar de nuevo la compra. La vista **Histórico** separa Bóveda, verificación SAT y póliza. Ante UUID compartido, baja o sustitución, comprueba XML, vigencia y relación 04 antes de cualquier reversión.

## 4. Revisar la invoice, la provisión y el dictamen

1. En **Integraciones → LibreCarga → Bandeja** abre la propuesta y su soporte. Coteja proveedor, país, identificación fiscal, folio, fecha, moneda, importes y servicio comprobado. Distingue terminación efectiva del servicio para el margen operativo, fecha de captura, factura, periodo del asiento y pago.
2. En **Costo del embarque y provisiones** revisa cada concepto. Si el costo estimado fue USD 1,000 y las facturas aprobadas cubren USD 600, la provisión por lo aún sin facturar debe explicar los USD 400 restantes. Comprueba póliza, fecha y monto. La cobertura se identifica por concepto de origen. Si falta el enlace, busca también pólizas históricas.
3. Ante provisión duplicada, cobertura incierta, divisa diferente o monto incompatible, revisa el devengo y documenta su reducción o reversión antes de aprobar. El control de cobertura de la migración `20261230000006` bloquea conflictos identificados en aprobaciones individuales y en lote. No ajusta las pólizas por su cuenta.
4. Si la invoice y el servicio están acreditados, con aprobación contable registra o vincula la póliza por el circuito correspondiente. Evita recapturar un documento recibido. Comprueba el vínculo y deja **Pendiente** el tratamiento fiscal hasta que el contador resuelva.
5. En el mes del documento abre **Dictámenes del despacho**. Verifica soporte y póliza, identifica la naturaleza, anota fundamento y guarda la decisión. **Procedente** asigna 100 %, **Parcial** requiere un porcentaje de 0.01 a 99.99 con hasta dos decimales, **Improcedente** asigna 0 % y **No aplica** queda fuera del cálculo. Un dictamen pendiente bloquea el periodo del documento, el de la póliza vinculada y los cierres anuales afectados.

## 5. Corregir y recuperar

| Situación | Acción segura |
|---|---|
| Se perdió una respuesta | Actualiza, comprueba acuse, póliza y cruce. Si la entrega sigue pendiente, recupera la misma versión desde LibreCarga. Una respuesta tardía conserva su acuse anterior. |
| Cambió una línea conciliada | Compara las versiones. Documenta autor, motivo, vínculo original y corrección. Desvincula sólo el cruce afectado si está autorizado y el periodo sigue abierto. Coordina el reintento en origen y vuelve a comprobar. Desvincular no revierte una póliza. |
| Cambió una invoice ya dictaminada | Con autorización, devuelve el dictamen a **Pendiente** con motivo. Corrige el origen, revisa el devengo y registra una nueva decisión. Se conserva el historial. |
| Periodo cerrado | Detén los cambios y solicita revisión al responsable del cierre. Si autoriza reabrir, conserva el corte previo, selecciona la empresa y periodo correctos y usa **Ajustes de empresa → Control y Candado Fiscal → Reabrir Periodo para Captura**. Comprueba también el candado anual y los demás meses afectados. Vuelve a conciliar, revisa diferencias, dicta y restablece el candado autorizado. |
| Solicitud de asistente | Sigue la [guía de MCP](mcp-librepaq.md). La aprobación sólo se realiza dentro de LibrePaq. |

Antes de dar por revisado el mes, entrega el control por cuenta, pólizas y comprobantes vinculados, diferencias abiertas con responsable y dictámenes pendientes. Los reportes provisionales que excluyen documentos sin porcentaje requieren revisión. El cierre interno y una reapertura no presentan ni corrigen declaraciones ante el SAT.

## Verificación técnica aislada

El piloto requiere Supabase y habilitación por empresa en `erp27_pilot`. En el laboratorio usa `VITE_CONCILIACION_2027=true` con una empresa sintética. SQLite queda fuera. Desde el repositorio hermano de LibreCarga ejecuta `node scripts/puente/local-replay-direct.mjs --run --conciliacion-2027`. En LibrePaq ejecuta `node scripts/test-librecarga-local.mjs`, `bun run typecheck` y `deno test --no-config --node-modules-dir=none supabase/functions/librecarga`. Las pruebas SQL usan transacciones reversibles. Consulta el [contrato de recepción](api-librecarga-v1.md) antes de actualizar un extremo del puente.

La migración inicial modifica la precisión y nulabilidad del porcentaje fiscal. Estima el bloqueo de tabla y ensaya la restauración antes de una publicación. Conserva las evidencias y versiones. Evita retirar una empresa del piloto o redondear porcentajes como mecanismo de recuperación.
