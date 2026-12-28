import { strict as assert } from "node:assert";
import { test } from "node:test";

test("MCP de expediente requiere un identificador y mantiene separada la aprobación", async () => {
  const { toolCall, withLinks } = await import("../mcp-librepaq/tools.ts");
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
