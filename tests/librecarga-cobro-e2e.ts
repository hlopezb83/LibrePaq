// Consumido exclusivamente por scripts/puente/local-review-collection.mjs de LibreCarga.
import { strict as assert } from "node:assert";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/database.types";
import type { Company } from "../src/shared/types";
import { decide, preview } from "../src/lib/librecarga/servicio";
import { initialReviewDate } from "../src/lib/librecarga/propuesta";
const company: Company = {
  id: "pc_empresa_a",
  name: "Empresa sintética",
  rfc: "PCO010101AA1",
  regimenFiscal: "601",
  codigoPostal: "01000",
  maskFormat: "",
  currentYear: 2026,
  currentPeriod: 11,
  createdAt: "2026-11-01",
};
const { LP_BRIDGE_E2E_TOKEN: token, LP_BRIDGE_E2E_KEY: key, LP_BRIDGE_EVENT: id } = process.env;
if (!token || !key || !id || !/^[a-f0-9-]{36}$/.test(id)) {
  throw Error("Requiere la prueba de cobranza local.");
}
const db = createClient<Database, "public">("http://127.0.0.1:58441", key, {
  accessToken: () => Promise.resolve(token),
  auth: { persistSession: false, autoRefreshToken: false },
});
const incoming = await db.from("lc_proposals").select(
  "id,company_id,kind,source,version,data,status,reason,previous_poliza_id,poliza_id,created_at,updated_at",
)
  .eq("company_id", company.id).eq("id", id).single();
if (incoming.error || !incoming.data) throw Error(incoming.error?.message || "Evento inexistente");
const p = incoming.data;
assert.ok(["receipt", "rep"].includes(p.kind));
assert.equal(p.status, "pending");
if (p.data.state === "cancelled") {
  assert.equal(p.data.cancelledOn, "2026-11-16");
  if (p.kind === "rep") assert.equal(p.data.fiscalCancellationConfirmed, true);
}
const options = {
  date: initialReviewDate(p),
  openingVerified: false,
};
if (p.source.startsWith("bank:")) {
  assert.equal(p.data.date, "2026-11-11");
  assert.equal(p.data.reclassifiedOn, "2026-11-16");
  assert.equal(options.date, p.data.reclassifiedOn);
  await assert.rejects(() => preview(company, id, { ...options, date: p.data.date }, db), /2026-11-16/);
}
if (p.kind === "rep" && p.data.state === "active") {
  assert.equal(p.data.paymentOn, "2026-11-11");
  await assert.rejects(() => preview(company, id, { ...options, date: "2026-11-02" }, db), /2026-11-11/);
}
const plan = await preview(company, id, options, db);
const amount = p.kind === "receipt" ? 58 : 8;
if (p.data.state === "cancelled") assert.ok(p.previous_poliza_id);
else {
  assert.equal(plan.movements.reduce((v, m) => v + m.cargo, 0), amount);
  assert.equal(plan.movements.reduce((v, m) => v + m.abono, 0), amount);
  assert.equal(
    plan.movements.filter((m) => m.accountId === "pc_collection_bank").length,
    p.kind === "receipt" ? 1 : 0,
  );
  if (p.kind === "rep") {
    assert.ok(
      plan.movements.every((m) => ["pc_collection_tax", "pc_ui_iva_pendiente"].includes(m.accountId)),
    );
  }
}
const ack = await decide(company, p, options, "approve", "Prueba de aplicación y complemento", plan, db);
assert.ok(ack && typeof ack === "object" && "poliza_id" in ack && ack.poliza_id);
console.log("Revisión LP", p.kind, p.data.state, ack.poliza_id);
