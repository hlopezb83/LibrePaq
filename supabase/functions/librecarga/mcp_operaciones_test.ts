import { strict as assert } from "node:assert";
import { test } from "node:test";
import { listTools, toolCall, withLinks } from "../mcp-librepaq/tools.ts";

const requestId = crypto.randomUUID();
const account = {
  requestId,
  code: "205-02-001",
  parentCode: "205-02",
  name: "Acreedor de prueba",
  satGroupCode: "205.02",
};
const debit = {
  code: "102-01-003",
  debit: "500.00",
  credit: "0",
  reference: "F-01",
};
const manual = {
  requestId,
  type: "INGRESO",
  date: "2026-08-20",
  concept: "Préstamo de prueba",
  movements: [
    debit,
    { ...debit, reference: "F-02" },
    { code: account.code, debit: "0", credit: "1000", reference: "F" },
  ],
};
const bank = {
  requestId,
  statementId: crypto.randomUUID(),
  version: 2,
  accountCode: debit.code,
};

test("Sólo preparación publica las propuestas y sus enlaces de revisión", () => {
  for (
    const [name, data] of Object.entries({
      lp_preparar_cuenta: account,
      lp_preparar_poliza_manual: manual,
      lp_preparar_incorporacion: bank,
    })
  ) {
    assert.equal(listTools(false).some((t) => t.name === name), false);
    const tool = listTools(true).find((t) => t.name === name);
    assert.equal(tool?.annotations.readOnlyHint, false);
    assert.equal(tool?.annotations.idempotentHint, true);
    assert.deepEqual(toolCall(name, data, true), {
      action: name.slice(3),
      data,
    });
    assert.equal(toolCall(name, data, false), null);
    for (const key of ["actor", "company", "approve", "decision"]) {
      assert.equal(toolCall(name, { ...data, [key]: "foo" }, true), null);
    }
    assert.equal(toolCall(name, { ...data, requestId: "bad" }, true), null);
  }
  assert.equal(
    withLinks({ id: requestId }, "https://local.invalid").url,
    "https://local.invalid/propuestas-mcp?mcp=" + requestId,
  );
});

test("Se acotan las partidas en MXN y se exige una versión sin selección parcial", () => {
  const post = (movements: unknown[]) =>
    toolCall("lp_preparar_poliza_manual", { ...manual, movements }, true);
  assert.equal(post([debit]), null);
  assert.equal(post(Array(41).fill(debit)), null);
  for (
    const change of [
      { debit: 500 },
      { debit: "0.001" },
      { credit: "-3" },
      { reference: "" },
      { currency: "USD" },
      { accountId: "otro" },
    ]
  ) {
    assert.equal(post([debit, { ...debit, ...change }]), null);
  }
  const incorporate = (changes: object) =>
    toolCall("lp_preparar_incorporacion", { ...bank, ...changes }, true);
  assert.equal(incorporate({ version: 0 }), null);
  assert.equal(incorporate({ lineIds: [requestId] }), null);
  assert.equal(incorporate({ accountCode: "" }), null);
  assert.equal(
    toolCall("lp_preparar_cuenta", { ...account, opening: 1 }, true),
    null,
  );
});
