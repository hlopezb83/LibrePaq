import { strict as assert } from "node:assert";
import { test } from "node:test";
import { validMonthly } from "./monthly.ts";

const org = crypto.randomUUID();
const query = { period: "2026-02-28", monthly: true };
const origin = {
  org,
  period: query.period,
  cutoff: "2026-01-01",
  asOf: "2026-03-01T00:01:12.234Z",
  expected: { cxc: 25.55, cxp: null, banks: -100, revenue: 0, costs: 0.07 },
  sources: 4,
  covered: 1,
  unacknowledged: 1,
  incomplete: 2,
};

test("Consultar no implica compartir. Acepta montos en centavos y fechas de Postgres y JS", () => {
  assert.ok(validMonthly(query, org));
  assert.ok(validMonthly({ ...query, origin }, org));
  assert.ok(validMonthly({ ...query, origin: { ...origin, asOf: "2026-03-01T00:01:12.234567+00:00" } }, org));
  for (const invalid of [
    { ...query, origin: null }, { ...query, monthly: false }, { ...query, period: "2026-02-30" },
    { ...query, origin, supplier: "privado" }, { ...query, metric: "banks" },
  ]) assert.equal(validMonthly(invalid, org), false);
});

test("Sin datos personales, otra empresa, cobertura incoherente o monedas ambiguas", () => {
  for (const change of [
    { org: crypto.randomUUID() }, { cutoff: "2026-03-02" }, { period: "2026-02-27" }, { rfc: "persona" },
    { asOf: "2026-02-30T10:00:00Z" }, { asOf: "2026-01-01T10:00:00-06:00" }, { asOf: "2026-01-01T24:01:00Z" },
    { incomplete: -1 }, { sources: 4.5 }, { sources: 5 }, { covered: "1" }, { sources: 2147483648 },
    { expected: { ...origin.expected, notes: "datos" } }, { expected: { ...origin.expected, cxc: 0.001 } },
    { expected: { ...origin.expected, banks: Infinity } }, { expected: { ...origin.expected, costs: "4" } },
  ]) assert.equal(validMonthly({ ...query, origin: { ...origin, ...change } }, org), false);
});

test("Cruce sólo de facturación y NC por operación, máximo 50 claves sin repetición", () => {
  const rows = Array.from({ length: 50 }, () => ({ kind: "purchase", source: crypto.randomUUID() }));
  const valid = { ...query, metric: "costs", sources: rows };
  assert.ok(validMonthly(valid, org));
  assert.ok(validMonthly({ ...query, metric: "revenue", sources: [{ kind: "sale_credit", source: crypto.randomUUID() }] }, org));
  for (const invalid of [
    { ...valid, origin }, { ...valid, metric: "banks" }, { ...valid, metric: "revenue" },
    { ...valid, sources: [] }, { ...valid, sources: [...rows, rows[0]] }, { ...valid, sources: [rows[0], rows[0]] },
    { ...valid, sources: [{ ...rows[0], amount: 100 }] }, { ...valid, sources: [{ ...rows[0], source: "no uuid" }] },
  ]) assert.equal(validMonthly(invalid, org), false);
});
