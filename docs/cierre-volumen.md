# Cierre anual con volumen y sesiones concurrentes

**Con 153,602 partidas y 97 renglones, repetir un cierre idéntico pasó de 1,755.70 a 182.13 ms de mediana.** La primera creación requirió 935.19 ms. La prueba del 21 de diciembre de 2026 comparó la versión integrada hasta la migración 48 con la que incluye la 49. Los datos son sintéticos. Los tiempos describen este laboratorio local y varían con la carga de la máquina.

## Cómo repetirlo

Desde la raíz del repositorio, ejecutar `node scripts/ci/erp-cierre-volumen.mjs` con Docker local y la imagen `public.ecr.aws/supabase/postgres:17.12.0.002` ya instalada. El [ejecutor](../scripts/ci/erp-cierre-volumen.mjs) verifica las huellas con `installPlan()`, usa el arranque de CI y crea un contenedor limpio por caso. Exige red desactivada, cero montajes y tareas de cron apagadas. La carga entra por la entrada estándar. Las sesiones concurrentes usan el socket Unix interno. Al terminar cada caso, el ejecutor elimina su contenedor y su almacenamiento.

Las dos corridas usaron Node 26.14.0, PostgreSQL 17.12, una imagen con identificador `0b64586fb84124b9070525a6528616594a1aa84a75d84cd4c3d43acc8de3ba92` y Docker con 16 procesadores lógicos y 7,952,269,312 bytes de memoria disponibles para el motor. No se reservaron recursos exclusivos.

## Qué se midió

La [prueba SQL](../scripts/ci/erp-cierre-volumen.sql) reparte las pólizas entre los doce meses de 2026 y añade un ejercicio previo con la cuarta parte del volumen. Cada póliza abona $123.45 a ingresos, carga $10.00 a costos, $13.45 a gastos y $100.00 al banco. El periodo 13 ya contiene un ajuste USD por $4.99 en pesos que aumenta el gasto. Diciembre está cerrado. La utilidad esperada es $100.00 por póliza ordinaria de 2026 menos $4.99.

Los conteos incluyen el historial y el ajuste USD antes del cierre. Cada caso ejecuta un alta y cinco repeticiones con `erp_close_year` bajo el rol `authenticated`. Cada operación confirma su propia transacción. El total incluye el RPC, la ejecución de las comprobaciones diferidas mediante `SET CONSTRAINTS ALL IMMEDIATE` y el `COMMIT`. Quedan fuera la instalación, la carga de datos, el navegador, la red y la pasarela HTTP. Las medianas se calculan por columna sobre las cinco repeticiones.

La corrida previa tenía 137 migraciones. El comando actual usa las 138 migraciones verificadas, incluida la 49. Entre mediciones también se ajustó la 37 para e.firma. El ensayo no usa e.firma. El conjunto de datos y los límites de medición se mantuvieron iguales. El comando reproduce la versión actual y verifica la conservación de partidas.

| Pólizas | Partidas | Renglones | Primera alta con 49, ms | Repetición antes, ms | Repetición con 49, ms | RPC con 49, ms | Diferidos con 49, ms |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 3,841 | 15,362 | 97 | 1,009.45 | 1,781.81 | 33.95 | 31.47 | 0.02 |
| 38,401 | 153,602 | 97 | 935.19 | 1,755.70 | 182.13 | 166.55 | 0.02 |
| 38,401 | 153,602 | 13 | 269.05 | 323.74 | 184.56 | 162.57 | 0.02 |

En la corrida previa, para 153,602 partidas y 97 renglones, los controles diferidos tomaron 1,542.53 ms de mediana. La [migración 49](../supabase/migrations/20261229000049_erp_cierre_idempotente.sql) conserva el cálculo, los permisos, los candados, el guardado de cabecera y su bitácora. Si el cierre anterior ya contiene exactamente las partidas generadas, evita borrarlas y volverlas a insertar. Por eso esas filas ya no disparan verificaciones diferidas en los reintentos idénticos. Las altas y las correcciones siguen sujetas a [los dos controles de partida doble](../supabase/migrations/20261229000032_erp_historial_y_partida_doble.sql).

| Partidas | Renglones | Cinco repeticiones antes, ms | Cinco repeticiones con 49, ms |
|---:|---:|---|---|
| 15,362 | 97 | 1781.81, 1797.38, 1734.86, 1696.33, 2569.65 | 42.80, 30.51, 65.49, 33.95, 25.94 |
| 153,602 | 97 | 1670.64, 1755.70, 1838.48, 1761.16, 1711.17 | 174.80, 182.13, 171.57, 193.90, 190.45 |
| 153,602 | 13 | 331.12, 337.48, 314.14, 323.17, 323.74 | 193.99, 184.56, 175.24, 211.16, 174.83 |

## Contención y comprobaciones

Una segunda sesión retiene una partida de 2026 con `FOR UPDATE`. El cierre debe devolver `CIERRE_EN_CURSO`, conservar las partidas anteriores con sus identificadores y dejar la empresa en diciembre. Tras liberar la edición, la ruta compatible `close_year_poliza_atomic` debe volver a cerrar con el mismo folio e identificador.

Durante ese último cierre se registra un candado de julio en una segunda empresa. `pg_blocking_pids` identifica la sesión del cierre como bloqueadora de la escritura. Se cronometra desde que PostgreSQL recibe el `INSERT` hasta que genera la fila de respuesta. El valor incluye la espera y el trabajo de la escritura. Cada cifra de contención procede de una sola observación por caso.

| Partidas | Renglones | Utilidad, MXN | Rechazo por edición con 49, ms | Candado de otra empresa antes, ms | Candado con 49, ms |
|---:|---:|---:|---:|---:|---:|
| 15,362 | 97 | 307,195.01 | 10.10 | 2,992.02 | 40.09 |
| 153,602 | 97 | 3,071,995.01 | 93.57 | 1,724.52 | 213.00 |
| 153,602 | 13 | 3,071,995.01 | 88.11 | 366.76 | 220.90 |

La prueba falla si las siete operaciones exitosas no comparten identificador, folio y utilidad, si cambia la cantidad esperada de pólizas o movimientos, si se pierde el ajuste USD, si se abre diciembre o si queda saldo en alguna cuenta de ingresos, costos o gastos. Al terminar, contrasta los importes por cuenta con el cálculo independiente y exige que la segunda empresa siga sin pólizas.

También exige conservar el contenido completo de las partidas, incluidos sus identificadores, y registrar un alta y seis actualizaciones de cabecera a nombre del actor de prueba. Fuera del cronómetro simula por separado una diferencia cuadrada de un centavo, un cambio de posición, un método de pago adicional y un nombre de cuenta anterior. En cada caso comprueba la reposición de los datos calculados. Después registra otro gasto y verifica que la solicitud obsoleta se rechaza con `CIERRE_DESACTUALIZADO` sin cambiar las partidas ni el periodo activo. Estas pruebas de corrección terminan con `ROLLBACK`.

## Riesgos pendientes

La [función de cierre](../supabase/migrations/20261229000045_erp_cierre_integridad.sql) toma un bloqueo `SHARE` de toda la tabla `period_locks`. Una escritura de candado de otra empresa espera hasta la confirmación. Esta observación se limita a los candados. Las consultas y otras operaciones tienen reglas de bloqueo distintas.

El bloqueo de la tabla se conserva para cubrir también el alta de un candado inexistente. Acortar los reintentos idénticos reduce la espera observada, pero las altas y rectificaciones todavía pueden retrasar cambios de candado en otras empresas. La migración 49 comprueba las huellas de las tres funciones implicadas y sus permisos antes de cambiar el guardado de pólizas.

El ensayo no mide múltiples empresas cerrando al mismo tiempo, la cola bajo carga sostenida ni el máximo de 500 renglones. No permite estimar percentiles de producción.
