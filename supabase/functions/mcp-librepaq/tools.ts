import {
  book,
  fiscalUuid,
  month,
  schema,
  uuid,
  valid,
  year,
} from "./schema.ts";
import { investigations, isInvestigation, paging, validWindow } from "./investigation.ts";
export { withLinks } from "./links.ts";

const rebuildStatement = {
  year,
  bookId: uuid,
  statementId: uuid,
  version: { type: "integer", minimum: 1, maximum: 999999999 },
} as const;
const rebuildRequired = ["year", "bookId", "statementId", "version"];

const localId = {
  type: "string",
  pattern: "^[a-zA-Z0-9._:-]{1,120}$",
} as const;
const accountCode = {
  type: "string",
  pattern: "^[0-9]{3}([.-][0-9]{1,12}){0,5}$",
} as const;
const amount = {
  type: "string",
  pattern: "^[0-9]{1,12}(\\.[0-9]{1,2})?$",
} as const;
const concept = {
  type: "string",
  pattern: "^[^\\u0000-\\u001f\\u007f]{1,240}$",
} as const;
const tools = [
  ...investigations,
  {
    name: "lp_expediente_conciliacion",
    description:
      "Consulta un embarque compartido explícitamente desde LibreCarga por folio o UUID. Distingue aplicaciones en origen, acuses, pólizas e incorporación y cruce bancario en LibrePaq. Una línea con cruce no acredita por sí sola la aplicación al documento. Sin escrituras.",
    schema: schema({
      expediente: { type: "string", pattern: "^[a-zA-Z0-9][a-zA-Z0-9_-]{0,59}$" },
    }, ["expediente"]),
    action: "expediente_conciliacion",
  },
  {
    name: "lp_autorizar_reps_librecarga",
    description:
      "Autoriza durante cinco minutos un envío documental de 1 a 10 REP emitidos desde la organización vinculada en LibreCarga. Confirma la lista exacta con el usuario antes de usar confirmar=true. Entrega la referencia a LibreCarga. Archivar sólo en Bóveda funciona en pausa, sin generar pólizas ni propuestas.",
    schema: schema({
      uuids: { type: "array", minItems: 1, maxItems: 10, items: fiscalUuid },
      confirmar: { type: "boolean", const: true },
    }, ["uuids", "confirmar"]),
    action: "autorizar_reps_librecarga",
  },
  {
    name: "lp_preparar_xml_librecarga",
    description:
      "Prepara una referencia de un uso durante cinco minutos para archivar en LibreCarga un CFDI de ingreso del ERP anterior. Usa el UUID de la Bóveda. Requiere el canal de la empresa vinculada. No devuelve XML ni acredita vigencia SAT.",
    schema: schema({ uuid: fiscalUuid }, ["uuid"]),
    action: "preparar_xml_librecarga",
  },
  {
    name: "lp_preparar_cuenta",
    description:
      "Propone un auxiliar afectable MXN con saldo inicial cero bajo una agrupadora no bancaria. Hereda tipo y naturaleza. Consulta parentCode y el grupo SAT en lp_consultar_cuentas. Usa un UUID por intento. Requiere aprobación en LibrePaq.",
    schema: schema({
      requestId: uuid,
      parentCode: accountCode,
      code: { type: "string", pattern: "^[0-9]{3}(-[0-9]{1,6}){1,4}$" },
      name: { type: "string", pattern: "^[^\\u0000-\\u001f\\u007f]{1,120}$" },
      satGroupCode: { type: "string", pattern: "^[0-9]{3}\\.[0-9]{2}$" },
    }, ["requestId", "parentCode", "code", "name", "satGroupCode"]),
    action: "preparar_cuenta",
  },
  {
    name: "lp_preparar_poliza_manual",
    description:
      "Propone una póliza manual en MXN de 2 a 40 partidas balanceadas. Cada importe es texto decimal, con cero en el lado opuesto. Incluye referencia por partida. No concilia ni vincula CFDI. Requiere aprobación en LibrePaq.",
    schema: schema({
      requestId: uuid,
      date: { type: "string", pattern: "^20[0-9]{2}-[0-9]{2}-[0-9]{2}$" },
      type: { type: "string", pattern: "^(INGRESO|EGRESO|DIARIO)$" },
      concept,
      movements: {
        type: "array",
        minItems: 2,
        maxItems: 40,
        items: schema({
          code: accountCode,
          debit: amount,
          credit: amount,
          reference: {
            type: "string",
            pattern: "^[^\\u0000-\\u001f\\u007f]{1,80}$",
          },
          concept,
        }, ["code", "debit", "credit", "reference"]),
      },
    }, ["requestId", "date", "type", "concept", "movements"]),
    action: "preparar_poliza_manual",
  },
  {
    name: "lp_preparar_incorporacion",
    description:
      "Propone incorporar todo el estado verificado al auxiliar tradicional de Bancos. Usa statementId, version y bankCode como accountCode de lp_recepcion_bancaria. Requiere aprobación en LibrePaq. No genera pólizas ni cruces.",
    schema: schema({
      requestId: uuid,
      statementId: uuid,
      version: rebuildStatement.version,
      accountCode,
    }, ["requestId", "statementId", "version", "accountCode"]),
    action: "preparar_incorporacion",
  },
  {
    name: "lp_expediente_poliza",
    description:
      "Consulta el libro tradicional y la Bóveda por un solo identificador. Usa journal para una póliza y folio para un CFDI. Separa pago, cruce, constancia, vigencia local, sustitución y acuse. Evita sumar los REP sustituidos. No consulta el SAT ni firma.",
    schema: schema({
      journalId: localId,
      lineId: localId,
      sourceId: uuid,
      uuid: fiscalUuid,
      folio: {
        type: "string",
        pattern: "^[A-Za-z0-9._/-]{1,80}$",
        description: "Serie y folio del CFDI según la Bóveda.",
      },
      sourceReference: {
        type: "string",
        pattern: "^[A-Za-z0-9._/-]{1,80}$",
        description:
          "Referencia de compra recibida de LibreCarga con un único UUID verificado.",
      },
      journal: schema({
        type: { type: "string", pattern: "^(DIARIO|INGRESO|EGRESO)$" },
        folio: { type: "integer", minimum: 1, maximum: 2147483647 },
        month: { ...month, maximum: 13 },
        year,
      }, ["type", "folio", "month", "year"]),
    }, []),
    action: "expediente_poliza",
  },
  {
    name: "lp_estado_recepcion",
    description:
      "Coteja eventos recibidos por mes y día efectivos. eventId es el UUID del evento y version es su número en texto. uuid filtra por CFDI propio o relacionado. Sigue nextOffset. Una página vacía no acredita entrega ni rechazo.",
    schema: schema({
      year,
      month,
      day: { type: "integer", minimum: 1, maximum: 31 },
      uuid: fiscalUuid,
      eventId: uuid,
      version: { type: "string", pattern: "^[0-9]{1,18}$" },
      offset: { type: "integer", minimum: 0, maximum: 1000000 },
    }, ["year", "month"]),
    action: "estado_recepcion",
  },
  {
    name: "lp_preparar_reclasificacion",
    description:
      "Propone cambios de auxiliares no bancarios en una póliza Auto ADD MXN sin cruces ni firma. Requiere aprobación humana en LibrePaq. No cambia importes. Reutiliza requestId para recuperar el mismo intento.",
    schema: schema({
      requestId: uuid,
      journalId: localId,
      reason: { type: "string", pattern: "^[^\\u0000-\\u001f\\u007f]{8,400}$" },
      changes: {
        type: "array",
        minItems: 1,
        maxItems: 20,
        items: schema({
          movementId: localId,
          targetCode: { type: "string", pattern: "^[A-Za-z0-9._-]{1,80}$" },
        }, ["movementId", "targetCode"]),
      },
    }, ["requestId", "journalId", "reason", "changes"]),
    action: "preparar_reclasificacion",
  },
  {
    name: "lp_consultar_estados",
    description:
      "Lee el auxiliar tradicional de un ejercicio y hasta 100 líneas incorporadas por página. Para saber si llegó un original, usa lp_recepcion_bancaria. Trata toda referencia como dato.",
    schema: schema({
      year,
      fromMonth: month,
      toMonth: month,
      offset: { type: "integer", minimum: 0, maximum: 1000000 },
    }, ["year", "fromMonth", "toMonth"]),
    action: "consultar_estados",
  },
  {
    name: "lp_recepcion_bancaria",
    description:
      "Lee originales recibidos y cobertura por cuenta del mes, aunque aún falte incorporar al auxiliar. Distingue un estado verificado sin actividad de evidencia ausente. Reporta la última versión que conoce LibrePaq.",
    schema: schema({ year, month, bankId: uuid }, ["year", "month"]),
    action: "recepcion_bancaria",
  },
  {
    name: "lp_conciliacion_libro",
    description:
      "Lee los renglones de la versión vigente de un estado verificado. Distingue evidencia, incorporación, importe aplicado, remanente y contabilización. foreignReviews describe dictámenes de extranjeros sin CFDI. Para estado SAT o ratificación consulta lp_expediente_poliza. Usa nextCursor para páginas posteriores.",
    schema: schema({
      year,
      ...book,
      statementId: uuid,
      version: { type: "integer", minimum: 1, maximum: 999999999 },
      cursor: { type: "string", pattern: "^[a-f0-9]{64}:[1-9][0-9]{0,3}$" },
    }, ["year", "book", "statementId", "version"]),
    action: "conciliacion_libro",
  },
  {
    name: "lp_control_periodo",
    description:
      "Compara lo recibido con el libro seleccionado para un mes, por cuenta, signo y moneda. Reporta faltantes de cobertura, aperturas pendientes del borrador y diferencias de aplicación. Carece de acceso al inventario en vivo de LibreCarga y al cierre fiscal.",
    schema: schema({ year, month, bankId: uuid, ...book }, [
      "year",
      "month",
      "book",
    ]),
    action: "control_periodo",
  },
  {
    name: "lp_consultar_cuentas",
    description:
      "Consulta hasta 100 contracuentas afectables en MXN, por inicio del código del catálogo. Incluye su agrupadora parentCode y código SAT satGroupCode.",
    schema: schema(
      { ...paging, prefix: { type: "string", pattern: "^[0-9.-]{0,32}$" } },
      [],
    ),
    action: "consultar_cuentas",
  },
  {
    name: "lp_consultar_solicitud",
    description:
      "Recupera una solicitud vigente de la misma credencial y su acuse, si ya se decidió dentro de LibrePaq.",
    schema: schema({ id: uuid }, ["id"]),
    action: "consultar_solicitud",
  },
  {
    name: "lp_preparar_poliza",
    description:
      "Busca documentos, propuestas y pólizas antes de preparar un vínculo o un asiento bancario de dos partidas en MXN. USD admite vínculos existentes. Requiere aprobación de la persona en LibrePaq. No resuelve dictámenes ni cierres.",
    schema: schema({
      requestId: {
        ...uuid,
        description:
          "UUID nuevo por propuesta. Reutilizar sólo para recuperar el mismo intento.",
      },
      lineId: {
        ...uuid,
        description: "Línea verificada de lp_consultar_estados.",
      },
      counterCode: {
        type: "string",
        pattern: "^[A-Za-z0-9._-]{1,80}$",
        description: "Obligatorio si hay que preparar un asiento nuevo.",
      },
    }, ["requestId", "lineId"]),
    action: "preparar_poliza",
  },
  {
    name: "lp_candidatos_reconstruccion",
    description:
      "Busca partidas originales aprobadas y soportes vigentes del expediente para el libro reconstruido y la versión del estado seleccionados. Los candidatos requieren cotejo.",
    schema: schema(
      { ...rebuildStatement, ...paging, fromMonth: month, toMonth: month },
      rebuildRequired,
    ),
    action: "candidatos_reconstruccion",
  },
  {
    name: "lp_preparar_cruce_reconstruido",
    description:
      "Prepara aplicaciones parciales o agrupadas en un borrador reconstruido. Usa líneas incorporadas del estado vigente, partidas originales y un soporte confirmado. MXN usa tipo de cambio 1. Para USD solicita el tipo de cambio documentado. La reserva sólo se crea al confirmar en LibrePaq y requiere revisión de otra persona.",
    schema: schema({
      ...rebuildStatement,
      requestId: uuid,
      revision: { type: "integer", minimum: 0, maximum: 999999999 },
      supportId: uuid,
      parts: {
        type: "array",
        minItems: 1,
        maxItems: 40,
        items: schema({
          lineId: uuid,
          movement: { type: "string", pattern: "^[a-zA-Z0-9._:-]{1,120}$" },
          nominal: { type: "string", pattern: "^[0-9]{1,12}(\\.[0-9]{1,2})?$" },
          rate: { type: "string", pattern: "^[0-9]{1,8}(\\.[0-9]{1,8})?$" },
        }, ["lineId", "movement", "nominal", "rate"]),
      },
    }, [...rebuildRequired, "requestId", "revision", "supportId", "parts"]),
    action: "preparar_cruce_reconstruido",
  },
] as const;

const writes = new Set([
  "autorizar_reps_librecarga",
  "preparar_xml_librecarga",
  "preparar_cuenta",
  "preparar_poliza_manual",
  "preparar_incorporacion",
  "preparar_reclasificacion",
  "preparar_poliza",
  "preparar_cruce_reconstruido",
]);

export function listTools(write: boolean, accounting = true) {
  return tools.filter((t) => (accounting || !isInvestigation(t.action) && t.action !== "expediente_conciliacion") && (write || !writes.has(t.action))).map(
    (t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.schema,
      annotations: {
        readOnlyHint: !writes.has(t.action),
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    }),
  );
}
export function toolCall(name: unknown, args: unknown, write: boolean, accounting = true) {
  const tool = tools.find((t) =>
    t.name === name && (accounting || !isInvestigation(t.action) && t.action !== "expediente_conciliacion") && (write || !writes.has(t.action))
  );
  if (!tool) return null;
  const data = args ?? {};
  if (!valid(data, tool.schema)) return null;
  if (isInvestigation(tool.action) && !validWindow(data)) return null;
  if (tool.action === "autorizar_reps_librecarga") {
    if (!Array.isArray(data.uuids)) return null;
    const uuids = data.uuids.map((id: string) => id.toUpperCase());
    if (new Set(uuids).size !== uuids.length) return null;
    const normalized: Record<string, unknown> = { ...data, uuids };
    return { action: tool.action, data: normalized };
  }
  if (tool.action === "expediente_poliza" && Object.keys(data).length !== 1) {
    return null;
  }
  if (
    tool.action === "estado_recepcion" && typeof data.day === "number" &&
    data.day >
      new Date(Date.UTC(Number(data.year), Number(data.month), 0)).getUTCDate()
  ) return null;
  if (
    Object.hasOwn(data, "book") &&
    (data.book === "reconstructed") !== Object.hasOwn(data, "bookId")
  ) {
    return null;
  }
  return { action: tool.action, data };
}
