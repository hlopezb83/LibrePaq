import { strict as assert } from "node:assert";
import { test } from "node:test";
import { listTools, toolCall } from "../mcp-librepaq/tools.ts";
import { project } from "../mcp-librepaq/read.ts";
import { cash, cents, difference, exchange } from "../mcp-librepaq/money.ts";
import { financial } from "../mcp-librepaq/finance.ts";
import { audit } from "../mcp-librepaq/audit.ts";
import type { Sources } from "../mcp-librepaq/audit-model.ts";

const base = { book: "traditional", year: 2026, fromPeriod: 11, toPeriod: 11 };
const origin = "http://127.0.0.1:58541";
const uuid = "10000000-0000-4000-8000-000000000001";
const version = "a".repeat(64);
test("las siete lecturas se apagan sin cambiar las ocho facultades de preparación", () => {
  for (const prepare of [false, true]) {
    const original = listTools(prepare, false);
    const all = listTools(prepare);
    assert.equal(original.length, prepare ? 17 : 9);
    const added = all.filter((t) => !original.some((o) => o.name === t.name));
    assert.equal(added.length, 7);
    for (const item of added) {
      const args = {
        ...base,
        ...(item.name === "lp_consultar_auxiliar" ? { accountId: "banco" } : {}),
        ...(item.name === "lp_consultar_hallazgos" ? { dataVersion: version } : {}),
      };
      assert.ok(item.annotations.readOnlyHint && !item.annotations.destructiveHint);
      assert.ok(toolCall(item.name, args, prepare));
      assert.equal(toolCall(item.name, args, prepare, false), null);
      for (
        const other of [
          { companyId: "externa" },
          { bookId: uuid },
          { revision: 1 },
          { generation: 2 },
          { limit: 101 },
          { limit: 0 },
          { cursor: "1.abc" },
          { fromPeriod: 12 },
          { year: 1999 },
          { book: "reconstructed" },
          { offset: 1 },
        ]
      ) {
        assert.equal(toolCall(item.name, { ...args, ...other }, prepare), null, item.name);
      }
    }
  }
});
test("no admitir filtros ambiguos, reglas repetidas ni importes con fracciones de centavo", () => {
  const ok = (name: string, args: object) => !!toolCall("lp_" + name, { ...base, ...args }, false);
  assert.ok(!ok("auditar_periodo", { rules: ["H01", "H01"] }));
  assert.ok(!ok("auditar_periodo", { rules: ["H00"] }));
  assert.ok(!ok("consultar_hallazgos", { period: 10, dataVersion: version }));
  assert.ok(!ok("consultar_polizas", { maxAmount: "100.009" }));
  assert.ok(!ok("consultar_polizas", { minAmount: "99999999999999.99", maxAmount: "99999999999999.98" }));
  assert.ok(!ok("consultar_cfdi", { detail: "payments" }));
  assert.ok(ok("consultar_cfdi", { uuid, detail: "payments" }));
  assert.ok(!ok("consultar_balanza", { includeDescendants: true }));
  assert.ok(ok("consultar_balanza", { book: "reconstructed", bookId: uuid, generation: 2, revision: 1 }));
  assert.ok(!ok("consultar_cfdi", { toPeriod: 13 }));
  assert.ok(ok("estados_financieros", { toPeriod: 13 }));
});
test("centavos y paridad por el producto completo con redondeo simétrico", () => {
  assert.equal(cash(exchange(10001, "17.25000000")!), "1725.17");
  assert.equal(cash(exchange(-1, "17.50000000")!), "-0.18");
  assert.equal(exchange(100, "0.00"), null);
  assert.equal(exchange(100, ""), null);
  assert.deepEqual(difference(300, 0), { amount: "3.00", percent: null });
  assert.deepEqual(difference(100, 300), { amount: "-2.00", percent: "-66.67" });
  assert.equal(cash(cents("-0.01")), "-0.01");
  assert.throws(() => cents("1.002"), /MCP_EVIDENCE/);
  assert.throws(() => cents("50000000000000.00"), /MCP_NARROW/);
});
test("un borrador enlaza al comprobante compartido y conserva su propia ruta de detalle", async () => {
  const scope = { company: "cliente-a", simulation: true, year: 2026, id: uuid, generation: 4, revision: 11 };
  const row = { journalId: "j-2", month: 11, uuid };
  const input = {
    scope,
    page: { skip: 0, size: 1 },
    payload: { universe: 1, rows: [row], matchedCount: 1, source: "journals" },
  };
  const result = await project("consultar_polizas", {}, input, origin);
  assert.equal(result.rows[0].url, undefined);
  assert.equal(new URL(String(result.rows[0].documentUrl)).pathname, "/add");
  assert.deepEqual(result.rows[0].lookup, {
    book: "reconstructed",
    bookId: uuid,
    generation: 4,
    revision: 11,
    fromPeriod: 11,
    toPeriod: 11,
    year: 2026,
    journalId: "j-2",
  });
  assert.equal(result.nextCursor, null);
  await assert.rejects(
    () => project("consultar_polizas", {}, { ...input, page: { skip: 0, size: 0 } }, origin),
    /MCP_EVIDENCE/,
  );
});
test("una agrupación filtrada sin el nivel intermedio no vuelve a sumar a la nieta", () => {
  const account = (id: string, level: number, parentCode: string | null) => ({
    id,
    code: id,
    name: level === 2 ? "Intermedia" : "Coincide",
    type: "ACTIVO",
    level,
    parentCode,
    nature: "DEUDORA",
    currency: "MXN",
    isAffectable: level === 3,
    selected: true,
    satGroupCode: "102.01",
    initialBalance: "0.00",
  });
  const accounts = [account("100", 1, null), account("102", 2, "100"), account("102.01", 3, "102")];
  const movements = [{
    account_id: "102.01",
    cargo: "81.00",
    abono: "0.00",
    polizas: { ejercicio: 2026, periodo: 11, origin: "MANUAL" },
  }];
  const result = financial(
    "consultar_balanza",
    { finance: { accounts, movements } },
    { ...base, text: "Coincide" },
    0,
    25,
  );
  const totals = result.totals as { filtered: { debit: string } };
  assert.equal(totals.filtered.debit, "81.00");
  assert.throws(
    () =>
      financial(
        "consultar_balanza",
        { finance: { accounts: [...accounts, accounts[0]], movements } },
        base,
        0,
        25,
      ),
    /MCP_EVIDENCE/,
  );
});
test("no hay cobertura completa si falta la configuración o la facultad fiscal", async () => {
  const input: Sources = {
    accounts: [],
    events: [],
    cuts: [],
    fiscal: null,
    fiscalAllowed: false,
    cutoff: "2026-01-01",
    documents: [],
    journals: [],
    paused: true,
  };
  const result = await audit(
    "auditar_periodo",
    input,
    { ...base, rules: ["H08", "H10", "H12"] },
    { company: "A" },
    0,
    25,
  );
  assert.deepEqual(result.missing, ["H08", "H10", "H12"]);
  assert.equal(result.matchedCount, 0);
  await assert.rejects(
    audit("auditar_periodo", input, { ...base, rules: ["H13"] }, { company: "A" }, 0, 25),
    /MCP_INPUT/,
  );
});

test("un REP con precisión no comprobable deja H04 pendiente y conserva las otras reglas", async () => {
  const payment = {
    invoice: uuid,
    date: "2026-11-18",
    part: "1",
    amount: "10.00001",
    unit: "MXN",
    currency: "MXN",
    rate: "1",
    source: "vault_record",
  };
  const rep = {
    id: "a",
    uuid,
    type: "P",
    date: payment.date,
    paid: payment.date,
    status: "VIGENTE",
    checkedAt: null,
    direction: "RECIBIDO",
    foreign: false,
    method: "",
    counterparty: "FICTICIO",
    currency: "XXX",
    rate: "",
    amount: "0",
    related: "",
    payments: [payment],
    replacements: ["b"],
  };
  const sources: Sources = {
    accounts: [],
    events: [],
    cuts: [],
    fiscal: null,
    fiscalAllowed: false,
    cutoff: "2026-01-01",
    journals: [],
    paused: true,
    documents: [rep, { ...rep, id: "b", uuid: "b", replacements: [] }],
  };
  const result = await audit(
    "auditar_periodo",
    sources,
    { ...base, rules: ["H02", "H04"] },
    { company: "A" },
    0,
    25,
  );
  assert.deepEqual(result.missing, ["H04"]);
  assert.equal(result.matchedCount, 0);
  const empty = { universe: 0, evaluated: 0, excluded: 0, notEvaluated: 0, reasons: {}, findings: 0 };
  assert.deepEqual(result.rules, {
    H02: empty,
    H04: { ...empty, universe: 1, notEvaluated: 1, reasons: { incompleteApplication: 1 } },
  });
});
