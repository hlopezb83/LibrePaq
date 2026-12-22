import { strict as assert } from "node:assert";
import { test } from "node:test";
import { validEvent } from "./event.ts";

test("Una invoice puede cubrir sólo parte del costo sin sumar de nuevo su estimación", () => {
  const source = crypto.randomUUID();
  const row = { source, original: 100.19, covered: 40, remaining: 60.19, currency: "USD", review: false };
  const event = {
    org: crypto.randomUUID(), id: crypto.randomUUID(), source: crypto.randomUUID(), version: 1, kind: "purchase",
    data: { date: "2026-10-31", amount: 40, state: "active", currency: "USD", foreign: true, costCoverage: [row] },
  };
  assert.ok(validEvent(event));
  assert.ok(!validEvent({ ...event, kind: "sale" }));
  for (const costCoverage of [[row, row], [{ ...row, remaining: 100.19 }], [{ ...row, source: "folio" }]]) {
    assert.ok(!validEvent({ ...event, data: { ...event.data, costCoverage } }));
  }
});
