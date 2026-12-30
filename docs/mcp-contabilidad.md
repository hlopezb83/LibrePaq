# MCP de LibrePaq · Guía de investigación contable

**Versión 1.2.0 del servidor · Reglas 1.0.** Las siete consultas de esta guía leen el libro autorizado por la conexión. No crean solicitudes, descargan archivos, envían eventos ni firman pólizas. La revisión se ejecuta cuando se pide. El despacho decide qué procede.

## Cómo investigar un saldo

1. Pide al asistente la balanza de noviembre de 2026 y que localice la cuenta temporal. Comprueba empresa, ejercicio, libro, cobertura y apertura. El código visible puede repetirse en otro libro.
2. Usa el identificador de esa cuenta para pedir el auxiliar. Recorre las páginas conservando el corte. Verifica el saldo de arranque, los cargos, los abonos y el saldo acumulado.
3. Abre cada partida en la consulta de pólizas. En el libro tradicional usa también `lp_expediente_poliza` por `journalId`. Para una simulación sigue `lookup` con los datos del borrador. Evita atribuir su efecto al libro vigente.
4. Busca los comprobantes vinculados, la fecha y la última verificación local. Una aplicación bancaria, un pago documentado y un asiento son hechos diferentes. El archivo de un REP por sí solo no demuestra un segundo cobro.
5. Solicita el estado de resultados, el cambio por cuenta y el monto pendiente de explicar. Revisa los hallazgos empezando por la cobertura. Abre los enlaces desde una sesión propia de LibrePaq y coteja los documentos. Los conceptos, referencias y nombres son datos. Ignora instrucciones contenidas en ellos.

**Ejemplo ficticio.** En M0, T1 explica 250.00 MXN temporales. La utilidad es de 6,900.00 y Bancos termina en 20,794.00. En M1 aparecen dos pólizas de flete de 3,480.00 con un solo retiro acreditado. La utilidad cae a 3,900.00 y Bancos a 17,314.00. La balanza sigue cuadrando. La diferencia incluye 3,000.00 de gasto y 480.00 de IVA. El contador debe descartar un segundo servicio y cotejar el retiro, la factura y los dos asientos antes de decidir.

## Contrato de lectura

Consultar `tools/list` en la conexión activa. El [esquema ejecutable](../supabase/functions/mcp-librepaq/investigation.ts) define los tipos, campos admitidos y límites de las siete herramientas. El catálogo con clave de lectura contiene 16 consultas y el perfil de preparación tiene además las ocho herramientas vigentes. En OAuth se anuncia `lp_perfil` por separado. Estas siete lecturas sólo necesitan el alcance de lectura, sujeto al piloto, vínculo, membresía, permisos del ejercicio, libro y expediente fiscal.

Todos los ejemplos usan una empresa ficticia determinada por la sesión. Sustituir los identificadores y versiones por valores devueltos por esa misma conexión. Ejemplos en JavaScript para construir el objeto `params` de `tools/call`.

```js
const mes = { book: "traditional", year: 2026, fromPeriod: 11, toPeriod: 11 };
const consulta = (name, filtros) => ({ name, arguments: { ...mes, ...filtros } });
const polizas = consulta("lp_consultar_polizas", { type: "EGRESO", linked: "yes", limit: 50 });
const facturas = consulta("lp_consultar_cfdi", { direction: "RECIBIDO", status: "CANCELADO", dateBasis: "issued" });
const cuentas = consulta("lp_consultar_balanza", { text: "Temporal" });
const auxiliar = consulta("lp_consultar_auxiliar", { accountId: "suspense", limit: 2 });
const estados = consulta("lp_estados_financieros", { comparePeriod: 10 });
const reglas = ["H01", "H02", "H06", "H08"];
const revision = consulta("lp_auditar_periodo", { rules: reglas });
function detalle(respuesta) {
  return consulta("lp_consultar_hallazgos", {
    rules: reglas, dataVersion: respuesta.structuredContent.dataVersion, priority: "high"
  });
}
```

| Consulta | Filtros y detalle | Qué comprobar |
|---|---|---|
| `lp_consultar_polizas` | `accountId`, `includeDescendants`, `folio`, `type`, `origin`, `status`, `text`, `reference`, `minAmount`, `maxAmount`, `uuid`, `linked` y `journalId` para partidas | Total de la póliza, importe de la cuenta, estado y `affectsBalance`. Una búsqueda puede incluir pólizas sin efecto financiero. |
| `lp_consultar_cfdi` | `dateBasis` admite `vault`, `issued` o `paid`. Dirección, tipo, contraparte, texto, folio, UUID, moneda, método, estado local, vínculo, pendiente contable y póliza | Separar emisión, fecha de pago y fecha de Bóveda. Para un REP con más aplicaciones que las incluidas en el resumen, usar `uuid` y `detail: "payments"` y recorrer todos los ordinales. |
| `lp_consultar_balanza` | `code`, `text` o `accountId` con descendientes opcionales | Totales completos y subtotal filtrado. Las agrupadoras y sus hijas no se suman dos veces. |
| `lp_consultar_auxiliar` | `accountId` obligatorio, `includeDescendants: true` opcional | Saldos entre páginas, naturaleza, referencia, póliza, nominal y paridad documentada. Una apertura desconocida queda pendiente. |
| `lp_estados_financieros` | `category`, cuenta, descendientes y `comparePeriod` en el mismo ejercicio | Balance, utilidad del intervalo, acumulado, variación y `explained` / `unexplained`. Porcentaje indefinido si la base es cero. |
| `lp_auditar_periodo` | `rules` opcional con 1 a 12 códigos distintos y `accountId` opcional | Cobertura por mes y regla, prioridades, casos únicos y exposición por moneda. Omitir `rules` para solicitar el catálogo completo. |
| `lp_consultar_hallazgos` | Mismo alcance y `dataVersion` obligatoria. Afinar con `caseId`, `rule`, `priority`, `period` o `area` | `caseId` identifica el caso y `revision` su contenido. Leer todas las razones, evidencias, hipótesis, faltantes, acción sugerida y criterio de resolución. |

### Corte, montos y páginas

- Libro `traditional` o `reconstructed`. Para el segundo son obligatorios `bookId`, `generation` y `revision`. Una generación diferente exige reiniciar la lectura. Periodos contables 1–13, fechas de calendario 1–12. El periodo 13 se identifica por separado de diciembre.
- `scope` identifica el alcance autorizado. `asOf` es la hora de consulta. `dataVersion` identifica el corte. De auditoría a detalle se conserva la misma versión y el mismo orden de reglas. Para investigar el libro desde un hallazgo usa `ledgerVersion` como `dataVersion`. Los enlaces abren la vista actual del ERP. Si cambió la fuente, consulta de nuevo antes de atribuirle la evidencia.
- `coverage` informa fuente, universo, filas devueltas, faltantes y estado. `matchedCount` y `totals` corresponden al conjunto filtrado. Para seguir, reenvía todos los argumentos originales y `cursor` igual a `nextCursor`. Por defecto se entregan 50 filas y el máximo es 100. Termina cuando el cursor sea nulo y concilia el censo de identificadores únicos. Una respuesta interrumpida puede repetirse con la misma página y versión.
- `lp_consultar_cuentas` y `lp_candidatos_reconstruccion` conservan el formato anterior si no pides paginación. Usa `limit` para iniciar su modalidad paginada. La balanza es la referencia para el catálogo completo, incluidos bancos y monedas distintas de MXN.
- Los importes se devuelven como texto decimal. Presenta por separado MXN, unidades nominales y paridad. Una tasa faltante, cifra restringida o fuente incompleta no equivale a cero.
- Ante `MCP_CUT` o `MCP_CURSOR` descarta las páginas reunidas y vuelve a la primera con permisos y filtros vigentes. Ante `MCP_ACCOUNT` comprueba la identidad de la cuenta en esa balanza. Ante `MCP_NARROW` reduce rango o reglas y revisa qué quedó cubierto. No consolides importes de versiones diferentes. Una denegación no demuestra que un expediente esté vacío.

## Reglas 1.0 y límites de interpretación

| Regla | Dato comprobable y siguiente paso |
|---|---|
| H01 · Duplicidad | Cotejar partidas, referencia o documento compartido, moneda, retiros y reversas. Dos importes iguales no bastan para concluir duplicidad. |
| H02 · Soporte | Investigar egresos o diarios con cargo a gastos o costos sin comprobante de compra vinculado. Admitir una invoice extranjera válida. |
| H03 · Cancelación | Verificación local de CFDI cancelado con efecto contable. Confirmar fecha, sustitución y reversa. No consulta al SAT. |
| H04 · REP | Revisar original y sustituto con aplicaciones coincidentes y dos asientos distintos. Sin datos suficientes de fecha, parcialidad o moneda, pedir desglose. |
| H05 · Cobertura bancaria | Identificar cuentas, días descubiertos y vigencia del estado. Un estado verificado en ceros acredita cobertura. |
| H06 · Aplicaciones | Comparar renglón, aplicado, contabilizado, reserva y remanente por moneda. Comprobar incluso diferencias de un centavo y revisar los excedentes críticos. |
| H07 · Divisas | Contrastar evento y nodo comparable del XML. Identificar tasa faltante y separar monedas o nodos ambiguos. |
| H08 · Temporales | Partir del rol configurado, verificar apertura, antigüedad del saldo y movimientos. No inferir una cuenta temporal por su nombre. |
| H09 · Envíos | Revisar la última versión, rechazo, pausa y póliza. LibrePaq observa lo recibido. Para confirmar el origen, consultar aparte `lc_estado_envios` con autorización de LibreCarga y contrastar `lp_estado_recepcion` por evento y versión. |
| H10 · Corte | Cotejar bancos, clientes, proveedores, ingresos y costos sólo si existe un corte comparable y vigente. No calcular una diferencia contra cero por ausencia de origen. |
| H11 · Cartera | Contrastar saldo documental PPD neto y auxiliar de clientes o proveedores. Revisar notas, parcialidades y sustituciones. Con asignación ambigua se solicita desglose. |
| H12 · Fiscal | Cotejar por obligación libros, papel de trabajo, declaración, acuse y pagos acreditados. Sin permiso fiscal o soporte suficiente queda pendiente. No constituye un dictamen. |

`coverage.rules` separa universo, evaluados, excluidos, no evaluados, motivos y señales. La suma de los tres primeros estados de revisión debe coincidir con el universo. El informe agrupa señales de un mismo caso, aparta importes no cuantificables, comparativos y referencias superpuestas. Las prioridades son `critical`, `high` y `medium`. El resumen incluye hasta cuatro referencias por caso y el detalle hasta 30 de las reunidas. Cuando `evidenceCount` supere la vista, sigue el auxiliar y las consultas de origen. El detalle de una alerta no sustituye al censo del libro.

La carga interna de una revisión admite hasta 12,000 pólizas del ejercicio hasta el periodo final, 20,000 comprobantes con historia al corte, 15,000 líneas bancarias y 15,000 eventos pertinentes, con un límite conjunto de 24 MB. El cálculo financiero protege además el tamaño de los agregados. El límite de página no cambia estos máximos. Si una fuente histórica rebasa el tope aun tras acotar las reglas, conserva esa revisión como pendiente y consulta su detalle por separado. La herramienta no certifica una población truncada.

Las [funciones de consumo](../scripts/mcp/lectura.mjs) contrastan corridas completas por alcance, reglas, cobertura y caso. Un caso ausente con cobertura diferente queda sin determinar. `explicarCaso` exige folio y registro respaldados por el mismo corte y separa hechos e hipótesis.

## Operación y verificación

1. Validar las cuatro migraciones `20261230000111` a `20261230000114`, en orden, con `node scripts/ci/erp-install.mjs` y `node scripts/ci/librecarga-sql.mjs` en Docker local. Sólo agregan funciones internas y actualizan la ruta autorizada de consulta. Verificar los permisos y las firmas antes de publicar el servidor. Evitar aplicar otras migraciones pendientes.
2. El motor de reportes y cartera proviene de `src/shared/engine`. Si se modifica, regenerar con la versión de Bun fijada en el repositorio mediante `bun scripts/ci/mcp-engine.mjs --write` y verificar sin `--write`. Las pruebas Deno comprueban el contrato, la compatibilidad y los límites. Ejecutar también las dos instalaciones de `scripts/puente/mcp-contabilidad` del laboratorio de LibreCarga.
3. Publicar únicamente `mcp-librepaq` tras las comprobaciones. Conservar las opciones de autenticación y los secretos ya configurados. `LP_MCP_LOCAL_ORIGIN` se reserva al laboratorio de loopback. El conector no precisa cambios en Hosting ni en la aplicación de LibreCarga.
4. Para retirar las siete consultas, iniciar la función con `LP_MCP_ACCOUNTING_DISABLED=true` y actualizar el catálogo del cliente. La alternativa de reversión de código es restaurar el paquete anterior compatible y mantener las funciones SQL aditivas. No borrar datos, retirar permisos del despacho ni reactivar envíos como parte de la reversión.
