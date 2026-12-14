# Guía de integración continua de LibreCarga y LibrePaq

## Flujo de trabajo

El check final se llama `CI`. Se ejecuta también en los PR contra `codex/puente-contable` durante la transición. Los PR de cambios coordinados llevan una línea independiente en su descripción, por ejemplo `Puente-PR: https://github.com/hlopezb83/LibrePaq/pull/8` en LibreCarga y el enlace recíproco en LibrePaq. Usar los números de la pareja real. Ambos PR deben estar abiertos y tener el mismo destino. Tras cambiar la otra rama, repetir también el CI del lado sin cambios.

Para cada PR relevante se resuelve una vez el SHA de main del otro producto. En el arranque sobre la rama del puente se usa esa rama de destino. Para incorporar los PR originales #648 y #8 a main, y en el push resultante, se consulta el historial de la primera migración del otro ERP. Si aún no existe, se usa su rama del puente. Los errores de consulta bloquean la ejecución. Se prueba además la pareja candidata si hay enlace. El check final vuelve a leer las revisiones y exige evidencia exacta. Antes de autorizar dos merges coordinados ejecutar desde cualquier árbol con GitHub CLI autenticado:

```sh
node scripts/ci/puente-vigencia.mjs NUMERO_LC NUMERO_LP
```

Si falta un resultado, caducó el artefacto (7 días) o cambió un commit, repetir los dos CI y la verificación. GitHub no dispara un evento en el otro repositorio al hacer push. Este control final de vigencia evita usar resultados anteriores durante la revisión. El comando no aprueba ni fusiona.

## Matriz obligatoria

El laboratorio de LibreCarga ejecuta las 30 etapas de actualización, seguidas de Chromium y ocho cortes. Las comprobaciones de negocio corresponden a estas etapas.

| Caso | Criterio |
|---|---|
| INT-01 | Autorización, organización, RFC y fecha de corte |
| INT-02 | Empresa independiente antes y después |
| INT-03 | Venta, XML y UUID sin duplicar |
| INT-04 | Gasto extranjero y huella del PDF recibido |
| INT-05 | Aprobación y diario balanceado |
| INT-06 | Cobro parcial, aplicación y banco |
| INT-07 | REP posterior, cancelación y banco sin duplicar |
| INT-08 | Baja confirmada y reversión |
| INT-09 | MXN, USD y última parcialidad al centavo |
| INT-10 | Pérdida del acuse, recuperación y corrección |
| INT-11 | Aislamiento entre empresas, roles, Bóveda y revocación |
| INT-12 | Cinco saldos contra importes independientes en ocho cortes |

La ejecución exhaustiva añade PostgreSQL limpio, cotejo de catálogos, navegador, series de 19, 17 y 15 regresiones y siete pruebas administrativas con huella del diario. Exige evidencia de H01 importe y signo, H02 retenciones, H03 históricos, H04 pendientes, H05 baja, H06 envío agotado, H07 filtro, H08 conteo, H09 tercero, H10 catálogo, H11 espacios, H12 detalle y H13 diferencia móvil.

## Reproducción y recuperación

Colocar ambos repositorios como hermanos llamados LibreCarga y LibrePaq. Para el recorrido local seguir `scripts/puente/README.md` en LibreCarga, desde un entorno limpio y con las versiones del workflow. Definir PUENTE_CASES como ruta absoluta a un archivo nuevo antes de empezar. Usar sólo las empresas sintéticas y Docker local. Nunca recuperar un fallo con credenciales reales, datos de clientes o una migración sobre servicios compartidos.

Para diagnóstico, abrir primero el trabajo que falló y revisar el nombre de la etapa. Una prueba funcional roja exige corrección y nueva ejecución. Los límites temporales del registro de imágenes admiten hasta cuatro reintentos con espera progresiva, sin cambiar de versión. Ante un incidente de infraestructura conservar el intento original y repetir el trabajo completo. No cambiar la línea base para admitir una regresión. Los artefactos del laboratorio sólo contienen revisiones, identificadores y conteos.

Para revertir la homologación antes de su adopción, cerrar los PR en borrador. Después, revertir únicamente los commits de CI afectados mediante otro PR, conservando siempre el contexto CI previamente exigido y las migraciones históricas.

## Operación

Las verificaciones individuales nocturnas están previstas a las 07:00 y 07:30 UTC. El laboratorio conjunto de LibreCarga corre a las 08:00 UTC. Tras incorporar ambos workflows a main, ejecutar manualmente el laboratorio completo con los dos SHA antes de liberar. Este proceso no publica ninguna aplicación.

Observar duración y suma de minutos de los trabajos por separado. Antes del cambio, las últimas ejecuciones duraron 238 y 60 segundos (2476 y 99 segundos acumulados, respectivamente). Objetivos de 5, 15 y 45 minutos para CI individual, puente y verificación completa. Medir mediana y p95 sobre 10 ejecuciones comparables antes de ajustar particiones o límites.

Para activar protecciones se requiere autorización posterior. Conservar el check CI de LibreCarga, verificar su origen GitHub Actions y, tras dos ejecuciones completas verdes, proponer el mismo contexto para main en LibrePaq. Retirar la rama transitoria de los filtros cuando ambos productos hayan llegado a main.


## Verificación específica de LibrePaq

Instalar con Bun 1.4.3 y el lockfile congelado tanto en la raíz como en scripts/ci/tools. Este segundo entorno usa TypeScript 6 para el analizador y no reemplaza el compilador 7 de la aplicación. Desde la raíz ejecutar:

```sh
node scripts/ci/tools/measure.mjs
node scripts/ci/librecarga-sql.mjs
node scripts/test-librecarga-local.mjs --coverage
node scripts/ci/line-coverage.mjs
bun run build
node scripts/ci/output.mjs
```

Definir BASE_SHA con el commit base antes de ejecutar. La cobertura inicial se calcula sobre src productivo. Se requiere 80 % en líneas nuevas y 90 % en lógica financiera. Al saldar deuda ejecutar measure.mjs con --prune. Revisar el diff de la reducción. Las migraciones nuevas se registran por SHA-256 de su texto UTF-8 sin BOM y con saltos LF en scripts/ci/history.json.
