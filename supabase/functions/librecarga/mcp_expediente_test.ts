import { strict as assert } from "node:assert";
import { test } from "node:test";
import { listTools, toolCall, withLinks } from "../mcp-librepaq/tools.ts";

test("MCP de expediente requiere un identificador y mantiene separada la aprobación", () => {
  assert.equal(toolCall("lp_expediente_poliza", {}, true), null);
  assert.equal(
    toolCall("lp_expediente_poliza", { lineId: "a", journalId: "b" }, true),
    null,
  );
  assert.equal(
    toolCall("lp_expediente_poliza", { journalId: "b", company: "otra" }, true),
    null,
  );
  assert.equal(
    toolCall("lp_expediente_poliza", { journalId: "b" }, false)?.action,
    "expediente_poliza",
  );
  const args = {
    requestId: "11111111-1111-4111-8111-111111111111",
    journalId: "pol_x",
    changes: [{ movementId: "p1", targetCode: "601-38-001" }],
    reason: "Prueba de revisión",
  };
  assert.equal(toolCall("lp_preparar_reclasificacion", args, false), null);
  assert.equal(
    toolCall("lp_preparar_reclasificacion", args, true)?.action,
    "preparar_reclasificacion",
  );
  assert.equal(
    toolCall("lp_preparar_reclasificacion", { ...args, approve: true }, true),
    null,
  );
  const report = withLinks({
    view: "reconciliation",
    company: "c",
    accountId: "a",
    version: 3,
    statementId: args.requestId,
    bankId: args.requestId,
    lines: [{ date: "2026-08-31", lineId: "l1", movementId: "m1" }],
  }, "https://local.invalid");
  assert.match(
    decodeURIComponent(JSON.stringify(report)),
    /"line":"l1","movement":"m1"/,
  );
});

const base = "https://local.invalid";
const company = "cliente-uno";
const uuid = "CCCCCCCC-EEEE-4000-8000-111111111111";
const receipt = {
  statementId: "aaaaaaaa-0000-4000-8000-222222222222",
  bankId: "bbbbbbbb-0000-4000-8000-333333333333",
  receiptMatches: true,
  from: "2026-08-01",
  version: 3,
};
const line = { date: "2026-08-31", lineId: "l1", movementId: "m1" };

test("La clave de la póliza es completa y excluye referencias y folios de CFDI", () => {
  const name = "lp_expediente_poliza";
  const journal = { type: "EGRESO", folio: 51, month: 9, year: 2026 };
  const listed = listTools(false).find((t) => t.name === name);
  assert.equal(listed?.inputSchema.properties.journal.type, "object");
  for (
    const fields of [{ journal }, { folio: "10284" }, {
      sourceReference: "FP-000222",
    }, { uuid }]
  ) {
    assert.deepEqual(toolCall(name, fields, false), {
      action: "expediente_poliza",
      data: fields,
    });
  }
  for (
    const fields of [
      { journal, folio: "51" },
      { journal: null },
      { journal: "EGRESO-51" },
      { journal: { ...journal, company: "otra" } },
      { journal: { ...journal, type: "PAGO" } },
      { journal: { ...journal, year: undefined } },
      { journal: { ...journal, month: 14 } },
      { journal: { ...journal, folio: "51" } },
      { journal: { ...journal, folio: -1 } },
      { journal: { ...journal, folio: 2147483648 } },
      { sourceReference: "" },
      { folio: "10284", sourceReference: "FP-000222" },
    ]
  ) assert.equal(toolCall(name, fields, true), null);
});

test("Día efectivo, UUID de CFDI, evento y versión conservan tipos diferentes", () => {
  const name = "lp_estado_recepcion";
  const scope = {
    year: 2026,
    month: 8,
    day: 31,
    uuid,
    version: "500",
    eventId: receipt.bankId,
  };
  assert.deepEqual(toolCall(name, scope, false)?.data, scope);
  assert(toolCall(name, { year: 2024, month: 2, day: 29 }, false));
  for (
    const patch of [
      { year: 2025, month: 2, day: 29 },
      { month: 9 },
      { day: 0 },
      { eventId: "500" },
      { version: 500 },
      { uuid: "P21" },
    ]
  ) {
    assert.equal(toolCall(name, { ...scope, ...patch }, false), null);
  }
});

test("El expediente abre el UUID y el cruce en sus periodos separados, sin invocar al SAT", () => {
  const report = withLinks({
    view: "file",
    company,
    documents: [{ uuid, satStatus: "VIGENTE", satCheckedAt: null }, {
      uuid: "EXT-LC-no-CFDI",
    }, { uuid, satCheckedAt: "2026-12-28T15:00:00Z", satSource: "manual" }],
    candidates: [{ uuid }],
    journals: [{
      journalId: "eg-51",
      year: 2026,
      month: 9,
      matches: [
        { ...line, accountId: "a", ...receipt },
        { ...line, accountId: "a", ...receipt, individual: false },
        { ...line, accountId: "a", ...receipt, version: null },
      ],
    }],
  }, base);
  const docs = report.documents as Record<string, string>[];
  const docUrl = new URL(docs[0].url);
  assert.equal(docUrl.pathname, "/add");
  assert.deepEqual(Object.fromEntries(docUrl.searchParams), {
    companyId: company,
    uuid,
  });
  assert.equal(
    docs[0].satVerification,
    "Registro local · sin fecha de verificación",
  );
  assert.equal(docs[1].url, undefined);
  assert.equal(
    docs[2].satVerification,
    "Consulta manual · 2026-12-28T15:00:00Z",
  );
  const [j] = report.journals as { url: string; matches: { url: string }[] }[];
  assert.deepEqual(Object.fromEntries(new URL(j.url).searchParams), {
    polizaId: "eg-51",
    companyId: company,
    ejercicio: "2026",
    periodo: "9",
  });
  const read = (idx: number) =>
    JSON.parse(
      new URL(j.matches[idx].url).searchParams.get("consultaBanco")!.slice(3),
    );
  assert.deepEqual(read(0), {
    company,
    account: "a",
    id: receipt.statementId,
    version: 3,
    originBank: receipt.bankId,
    year: 2026,
    month: 8,
    cruce: { line: "l1", movement: "m1" },
  });
  assert.equal(read(1).line, "l1");
  assert.equal(read(1).cruce, undefined);
  assert.equal(j.matches[2].url, undefined);
});

test("Las líneas sin incorporar se abren en el acuse específico y verificado", () => {
  const context = { company, book: { year: 2026, kind: "traditional" } };
  const received = withLinks({
    ...context,
    view: "reception",
    month: 8,
    documents: [receipt],
  }, base);
  const target = new URL(String(received.url));
  const several = withLinks({
    ...context,
    view: "reception",
    month: 8,
    documents: [receipt, { ...receipt, statementId: uuid }],
  }, base);
  assert.deepEqual(
    Object.fromEntries(new URL(String(several.url)).searchParams),
    {
      empresaBanco: company,
      mesBanco: "2026-08",
    },
  );
  assert.equal(target.pathname, "/integraciones/librecarga");
  assert.deepEqual(Object.fromEntries(target.searchParams), {
    empresaBanco: company,
    mesBanco: "2026-08",
    cuentaOrigen: receipt.bankId,
    acuse: receipt.statementId,
    versionAcuse: "3",
  });
  const args = {
    ...context,
    view: "reconciliation",
    ...receipt,
    lines: Array.from(
      { length: 66 },
      () => ({
        date: "2026-08-31",
        stage: "awaiting_incorporation",
        lineId: null,
      }),
    ),
  };
  const book = withLinks(args, base);
  assert.equal(book.url, target.href);
  assert(
    (book.lines as { url: string }[]).every((row) => row.url === target.href),
  );
  for (
    const invalid of [{ company: null }, { receiptMatches: false }, {
      version: 0,
    }, { bankId: "mal" }]
  ) {
    const noUrl = withLinks({ ...args, ...invalid }, base);
    assert(
      (noUrl.lines as { url?: string }[]).every((row) => row.url === undefined),
    );
  }
});
