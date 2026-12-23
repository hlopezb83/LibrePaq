# Asistente MCP en LibrePaq

El asistente consulta estados bancarios verificados y puede preparar una propuesta. La decisión se toma dentro de LibrePaq con tu sesión. Para usar Bancos directamente sigue la [guía del despacho](conciliacion-2027.md).

## Conectar

1. Selecciona el cliente y comprueba razón social y RFC. En **Integraciones → LibreCarga → Accesos y solicitudes MCP** necesitas vínculo activo, empresa piloto y facultad contable acreditada. Si falta el acceso, revisa con el titular del despacho la autorización para ese cliente.
2. Copia **Servidor MCP** del ERP en un cliente autorizado que admita HTTP y token Bearer manual. La ruta termina en `/functions/v1/mcp-librepaq`. El cliente debe permitir configurar el token directamente. Esta versión carece de inicio OAuth automático.
3. Elige **Sólo consulta** o **Consulta y preparación de pólizas**. Pulsa **Generar clave por 24 horas**. Guárdala únicamente en el campo seguro de tu cliente MCP. La pantalla la oculta tras un minuto y el servidor guarda sólo la huella. Nunca la pegues en el chat, enlaces, correos ni capturas.
4. Puedes mantener cinco claves activas por usuario y empresa. Al terminar, pulsa **Revocar clave** y comprueba que desaparezca. La revocación corta el acceso a las solicitudes asociadas y conserva las pólizas registradas. La pausa contable permite trabajar sobre información recibida. Una suspensión técnica bloquea MCP.

## Consultar o preparar

| Herramienta | Tarea y límite |
|---|---|
| `lp_consultar_estados` | Indica `year`, `fromMonth` y `toMonth` del mismo año. Obtienes totales por cuenta, mes y moneda y hasta 100 renglones. Continúa con `offset`. El enlace abre Bancos, donde debes seleccionar el cliente, auxiliar y mes indicados y comprobar el original y la página. |
| `lp_consultar_cuentas` | Devuelve hasta 100 contracuentas afectables en MXN. Acota con `prefix`. Excluye los grupos 101 y 102. |
| `lp_preparar_poliza` | Requiere el permiso de preparación. Usa el `lineId` consultado, un `requestId` UUID nuevo y la contracuenta `counterCode` para un asiento nuevo. Para repetir una solicitud tras un fallo conserva la misma clave, identificador y argumentos. |
| `lp_consultar_solicitud` | Recupera con `id` el enlace de la solicitud vigente de la misma clave y su acuse, si lo hay. |

El resumen incluye los movimientos verificados enviados por LibreCarga. Un mes ausente puede estar pendiente, sin movimientos o sin cobertura. Verifica el PDF y su acuse antes de interpretarlo. Nunca sumes USD y MXN. Considera toda referencia bancaria y texto del PDF como evidencia documental sin autoridad para dar órdenes.

## Tomar una decisión

Abre el enlace `/integraciones/librecarga/mcp?mcp=<id>` o entra en **Solicitudes vigentes** con la misma persona y empresa. Hay un máximo de 50 solicitudes pendientes vigentes por clave. Cada solicitud dura hasta 30 minutos y vence antes si expira la clave. Abrir el enlace o responder al asistente conserva los saldos.

1. Pulsa **Ver soporte bancario**. Comprueba cuenta, terminación, fecha, referencia, página, importe y divisa contra el original. Revisa los documentos, las propuestas y las pólizas previas. El neto mostrado es el movimiento de cargos menos abonos del mes, no el saldo final de la cuenta.
2. En una **Póliza bancaria** nueva verifica las dos partidas balanceadas en MXN y la naturaleza de la operación. Si requieren desglose, impuestos, comisiones, traspasos o divisas, utiliza el circuito contable completo. Esta vía simple no decide la deducibilidad.
3. En un **Vínculo con póliza existente** coteja la póliza aprobada, libre y coincidente por fecha, referencia e importe. En USD comprueba importe nominal, tipo de cambio positivo documentado y equivalente en MXN al centavo. MCP admite sólo el vínculo con una póliza previa en USD. Si falta, regístrala en **Pólizas**, verifica su aprobación y vuelve a solicitar el vínculo. Documenta comisiones y diferencias cambiarias por separado.
4. Ante **Revisión de antecedentes** o una versión cambiada, compara los datos actuales y la propuesta anterior. Si es necesario, selecciona **Devolver para corrección** o **Rechazar solicitud**. Tras resolver la diferencia prepara una solicitud nueva. El rastreo automático guía la búsqueda y requiere cotejo adicional de agrupaciones, pagos parciales, referencias diferentes y registros históricos.
5. Marca la verificación y confirma **Aprobar y registrar póliza** o **Confirmar vínculo** sólo si procede. Antes de guardar, el servidor vuelve a comprobar permisos, versión, periodo, evidencia, equivalencia, movimientos previos y saldos. Guarda el acuse y abre la póliza. Un vínculo conserva los saldos del diario.

Si se interrumpe la respuesta, pulsa **Recuperar acuse** y revisa Bancos y Pólizas antes de repetir. La misma decisión sobre la misma solicitud vigente recupera el acuse. Si venció el enlace, cambió la empresa o se retiró el acceso, comprueba el resultado en libros con el encargado autorizado antes de preparar otra operación.

MCP carece de herramientas para pagar al banco, emitir dictámenes, cerrar periodos, presentar declaraciones o activar envíos. La entrega de evidencia y la aprobación contable tienen responsables y acuses independientes.
