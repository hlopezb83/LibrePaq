import { strict as assert } from "node:assert";
import { test } from "node:test";
import { listTools, toolCall, withLinks } from "../mcp-librepaq/tools.ts";

test("el expediente MCP sólo admite consulta sobre la empresa de la sesión", () => {
  const name = "lp_expediente_conciliacion";
  const tool = listTools(false).find((entry) => entry.name === name);
  assert.equal(tool?.annotations.readOnlyHint, true);
  assert.equal(listTools(true, false).some((entry) => entry.name === name), false);
  assert.equal(toolCall(name, { expediente: "ELIMP00373" }, false)?.action, "expediente_conciliacion");
  assert.equal(toolCall(name, { expediente: "ELIMP00373" }, true, false), null);
  assert.equal(toolCall(name, { expediente: "ELIMP00373", company: "otra" }, true), null);
  assert.equal(toolCall(name, { expediente: "../otro" }, true), null);
});

test("enlaza el expediente y la póliza acreditada, sin link de Bóveda para un documento ambiguo", () => {
  const shipmentId = crypto.randomUUID();
  const result = withLinks({
    view: "shipment_dossier",
    company: "empresa-prueba",
    shipmentId,
    documents: [{
      uuid: crypto.randomUUID(),
      vaultUnique: false,
      journal: { journalId: "poliza-prueba", year: 2026, month: 10 },
    }],
  }, "https://librepaq.com");
  assert.equal(new URL(String(result.url)).searchParams.get("expediente"), shipmentId);
  const documents = result.documents as { vaultUrl?: string; journal: { url: string } }[];
  const document = documents[0];
  assert.equal(document.vaultUrl, undefined);
  assert.equal(new URL(document.journal.url).searchParams.get("companyId"), "empresa-prueba");
});
