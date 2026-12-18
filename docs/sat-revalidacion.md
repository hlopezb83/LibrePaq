# Revalidación de CFDI en LibrePaq Cloud

La vigilancia abarca todas las empresas de Cloud con CFDI, incluso si nunca se vincularon a LibreCarga. La versión local SQLite mantiene la consulta manual y el modo de demostración. El verificador omite los gastos extranjeros sin CFDI.

## Activación por empresa

Para una instalación gradual, aplicar las migraciones 20261229000005 y 20261229000006 en una sola transacción. Antes del COMMIT, establecer rollout_all en false en sat_throttle y pausar únicamente librepaq-sat-revalidate mediante cron.alter_job. Comprobar que las colas y sat_pilot estén vacías. El cierre anterior sigue disponible fuera del piloto.

Tras la autorización, incorporar la empresa a sat_pilot y activar el trabajo en la misma transacción. El control de cierre y la incorporación de documentos se habilitan juntos. El valor predeterminado true conserva el alcance global de instalaciones existentes. El piloto es para altas graduales. Retirar una empresa de la lista no cancela el trabajo ya encolado. Para detener el procesamiento, pausar primero el trabajo y comprobar las ejecuciones en curso.

## Operación

- El cron comprueba cada minuto si hay trabajo. Cada 15 minutos incorpora documentos nuevos. La descarga de XML mantiene la frecuencia que eligió cada empresa.
- Para empresas que autorizaron descargas automáticas y tienen e.firma vigente se solicitan metadatos por año de emisión y sentido. Se revisa el año en curso diariamente y los anteriores cada semana. Los archivos TXT se procesan en memoria con un límite de 16 MiB descomprimidos por paquete. Si un paquete falta, falla o excede el límite, los documentos sin confirmar siguen programados por UUID.
- Solo una coincidencia de empresa, sentido, año, UUID y estado acredita una revisión por metadatos. Los cambios se confirman individualmente. Sin e.firma habilitada se usa directamente ConsultaCFDI. Un REP se consulta con total fiscal cero.
- Una cancelación en proceso vuelve a consultarse a las seis horas. Los errores conservan el estado anterior y generan reintentos con espera creciente, hasta seis horas. La cola automática reserva como máximo una consulta individual por segundo entre empresas y espera 15 minutos ante saturación. Las consultas manuales permanecen independientes.
- Las revisiones para cierre tienen prioridad, seguidas de discrepancias y cancelaciones en proceso. El mes efectivo del REP corresponde al pago. El cierre requiere evidencia de las últimas 24 horas y sin diferencias pendientes. Si faltan comprobaciones, el primer intento las programa. Repetir el cierre una vez finalizadas. El periodo 13 comprueba el ejercicio completo.
- La Bóveda muestra avisos para comprobantes cancelados con póliza dentro del alcance seleccionado. El contador debe conciliar los depósitos y retiros antes de decidir una reversión. El verificador nunca crea, revierte ni desvincula pólizas. En el puente, tanto 102-01-001 como 102.01.001 y 102 se consideran cuentas bancarias.

## Activación posterior

1. Verificar en el entorno autorizado la configuración de cron de SAT, la URL de la función existente y el emparejamiento de la configuración de Vault y Edge. No registrar claves.
2. Desplegar la revisión de `sat-soap-sync` que admite `cron-revalidate` y aplicar la migración incremental `20261229000005_sat_revalidacion.sql`. La migración instala el trabajo y el control de cierre. Hacerlo fuera de una ventana de cierre. Publicar el frontend de la misma revisión.
3. Revisar la respuesta HTTP de la función y los contadores de reintentos. El éxito de pg_cron por sí solo no confirma la consulta de vigencia.
4. Validar un ciclo de emitidos y recibidos. Si hay retrasos, medir la antigüedad de la cola y revisar los errores por empresa antes de ampliar el ritmo de consulta.

```sql
select priority, last_error, count(*) as pendientes, min(due) as desde
from public.sat_watch where due <= now() group by 1,2;
select direction, year, last_error, count(*) from public.sat_meta_jobs group by 1,2,3;
select source, previous_status, status, count(*) from public.sat_checks
where checked_at > now() - interval '24 hours' group by 1,2,3;
```

Para pausar el proceso, desactivar exclusivamente el trabajo `librepaq-sat-revalidate` con `cron.alter_job`. Reanudar el mismo trabajo para recuperar pendientes. Una pausa prolongada puede impedir cierres por vencimiento de la evidencia. Mantener los registros y los candados.

## Regresión local

Ejecutar `node scripts/test-librecarga-local.mjs --coverage`, `bun run typecheck` y `node scripts/ci/librecarga-sql.mjs`. El último comando prueba instalación y actualización con PostgreSQL 17 sin red y cron desactivado. Los casos de CI usan ocho UUID aleatorios, fechas de pago de noviembre y diciembre e importes sintéticos. La comprobación privada reprodujo además los ocho UUID de la auditoría y sus estados conocidos en memoria, sin adjuntar datos de clientes a Git. Las respuestas de los servicios externos se simulan.
