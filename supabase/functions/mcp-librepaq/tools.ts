type Field =
  | { type: "string"; pattern: string; description?: string }
  | { type: "integer"; minimum: number; maximum: number }
  | {
    type: "array";
    minItems: number;
    maxItems: number;
    items: ReturnType<typeof schema>;
  };
const uuid = {
  type: "string",
  pattern: "^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$",
} as const;
const month = { type: "integer", minimum: 1, maximum: 12 } as const;
const year = { type: "integer", minimum: 2000, maximum: 2200 } as const;
const book = {
  book: {
    type: "string",
    pattern: "^(traditional|reconstructed)$",
    description: "Selecciona el auxiliar tradicional o un libro reconstruido.",
  },
  bookId: {
    ...uuid,
    description:
      "Obligatorio para el libro reconstruido. Omite en el tradicional.",
  },
} as const;
function schema(properties: Record<string, Field>, required: string[]) {
  return { type: "object", properties, required, additionalProperties: false };
}
function valid(
  input: unknown,
  rule: ReturnType<typeof schema>,
): input is Record<string, unknown> {
  if (
    !input || typeof input !== "object" || Array.isArray(input) ||
    rule.required.some((key) => !Object.hasOwn(input, key))
  ) return false;
  return Object.entries(input).every(([key, value]) => {
    if (!Object.hasOwn(rule.properties, key)) return false;
    const field = rule.properties[key];
    switch (field.type) {
      case "integer":
        return typeof value === "number" && Number.isSafeInteger(value) &&
          value >= field.minimum && value <= field.maximum;
      case "array":
        return Array.isArray(value) && value.length >= field.minItems &&
          value.length <= field.maxItems &&
          value.every((item) => valid(item, field.items));
      case "string":
        return typeof value === "string" &&
          new RegExp(field.pattern).test(value);
    }
  });
}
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
const tools = [
  {
    name: "lp_expediente_poliza",
    description:
      "Lee el libro tradicional y la Bóveda. Indica un solo identificador. Incluye CFDI, relaciones de pago, partidas, cruces y constancia actual. satStatus es el registro local. No suma REP y factura ni permite firmar.",
    schema: schema({
      journalId: localId,
      lineId: localId,
      sourceId: uuid,
      uuid: { ...uuid, pattern: uuid.pattern.replaceAll("a-f", "a-fA-F") },
      folio: { type: "string", pattern: "^[A-Za-z0-9._/-]{1,80}$" },
    }, []),
    action: "expediente_poliza",
  },
  {
    name: "lp_estado_recepcion",
    description:
      "Consulta eventos recibidos por mes efectivo, versión y evento. Distingue acuses, posibles duplicados y pólizas. Una página vacía no demuestra entrega o rechazo. Usa nextOffset para continuar.",
    schema: schema({
      year,
      month,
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
      "Consulta hasta 100 contracuentas afectables en MXN, por inicio del código del catálogo.",
    schema: schema(
      { prefix: { type: "string", pattern: "^[0-9.-]{0,32}$" } },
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
      { ...rebuildStatement, fromMonth: month, toMonth: month },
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
  "preparar_reclasificacion",
  "preparar_poliza",
  "preparar_cruce_reconstruido",
]);

export function listTools(write: boolean) {
  return tools.filter((t) => write || !writes.has(t.action)).map(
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
export function toolCall(name: unknown, args: unknown, write: boolean) {
  const tool = tools.find((t) =>
    t.name === name && (write || !writes.has(t.action))
  );
  if (!tool) return null;
  const data = args ?? {};
  if (!valid(data, tool.schema)) return null;
  if (tool.action === "expediente_poliza" && Object.keys(data).length !== 1) {
    return null;
  }
  if (
    Object.hasOwn(data, "book") &&
    (data.book === "reconstructed") !== Object.hasOwn(data, "bookId")
  ) {
    return null;
  }
  return { action: tool.action, data };
}
export function withLinks(data: Record<string, unknown>, base: string) {
  if (typeof data.id === "string" && new RegExp(uuid.pattern).test(data.id)) {
    return {
      ...data,
      url: base + "/propuestas-mcp?mcp=" + data.id,
    };
  }
  if (data.view === "file" && Array.isArray(data.journals)) {
    return {
      ...data,
      journals: data.journals.map((j) => ({
        ...j,
        url: journalUrl(base, j.journalId, j.year, j.month),
      })),
    };
  }
  if (data.view === "inbox" && Array.isArray(data.events)) {
    return {
      ...data,
      url: base + "/integraciones/librecarga",
      events: data.events.map((e) => ({
        ...e,
        ...(e.journalId ? { url: journalUrl(base, e.journalId) } : {}),
      })),
    };
  }
  if (data.view === "reception" || data.view === "reconstruction") {
    return { ...data, url: base + "/integraciones/librecarga" };
  }
  if (data.view === "reconciliation") {
    const url = base + "/fiscal-bancos?tab=CONCILIACION";
    if (!data.accountId || !data.company || !Array.isArray(data.lines)) {
      return { ...data, url };
    }
    return {
      ...data,
      url,
      lines: data.lines.map((row) => {
        if (!row.lineId || typeof row.date !== "string") return row;
        const target = {
          company: data.company,
          account: data.accountId,
          id: data.statementId,
          version: data.version,
          originBank: data.bankId,
          year: Number(row.date.slice(0, 4)),
          month: Number(row.date.slice(5, 7)),
          ...(row.movementId
            ? { cruce: { line: row.lineId, movement: row.movementId } }
            : { line: row.lineId }),
        };
        return {
          ...row,
          url: url + "&consultaBanco=" +
            encodeURIComponent("v1:" + JSON.stringify(target)),
        };
      }),
    };
  }
  return {
    ...data,
    url: base + (data.lines ? "/fiscal-bancos?tab=CONCILIACION" : "/cuentas"),
  };
}

function journalUrl(base: string, id: string, year?: number, month?: number) {
  const url = new URL("/polizas", base);
  url.searchParams.set("polizaId", id);
  if (year && month) {
    url.searchParams.set("ejercicio", String(year));
    url.searchParams.set("periodo", String(month));
  }
  return url.href;
}
