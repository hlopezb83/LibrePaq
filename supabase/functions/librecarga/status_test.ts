import { strict as assert } from "node:assert";
import { test } from "node:test";
import { connectionReceipt, validStatus } from "./status.ts";

const org = crypto.randomUUID();
test("El acuse sólo expone la identidad y la fecha del vínculo autenticado", () => {
  const link = { company_id: "cliente", org_id: org, rfc: "AAA010101AAA", cutoff: "2026-01-01",
    token_hash: "privado", companies: { rfc: "otro" }, receive_suspended: true };
  assert.deepEqual(connectionReceipt(link), {
    company: "cliente", org, rfc: "AAA010101AAA", cutoff: "2026-01-01",
  });
});

const first = { org, paused: false, suspended: true, queued: 0, failed: 0, lastSuccessAt: null };

test("Un contacto admite pausas independientes y fechas de PostgreSQL y de JavaScript", () => {
  assert.ok(validStatus(first, org));
  for (const lastSuccessAt of ["2026-12-13T00:00:01.123Z", "2026-12-13T00:00:00.123456+00:00"]) {
    assert.ok(validStatus({ ...first, paused: true, suspended: false, queued: 15, failed: 4, lastSuccessAt }, org));
  }
});

test("La telemetría rechaza otra organización, datos de documentos y métricas inválidas", () => {
  assert.equal(validStatus(first, crypto.randomUUID()), false);
  const invalidInputs = [
    null,
    [],
    {},
    { ...first, paused: 1 },
    { ...first, suspended: null },
    { ...first, failed: -1 },
    { ...first, queued: 2.5 },
    { ...first, queued: 2147483648 },
    { ...first, failed: "12" },
    { ...first, lastSuccessAt: "2026-12-30" },
    { ...first, lastSuccessAt: "infinity" },
    { ...first, amount: 100 },
    { ...first, reason: "Texto ajeno al diagnóstico" },
  ];
  for (const data of invalidInputs) assert.equal(validStatus(data, org), false);
});
