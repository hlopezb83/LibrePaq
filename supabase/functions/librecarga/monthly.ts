import { uuid, validDay } from "./event.ts";

type Payload = Record<string, unknown>;
function object(value: unknown): value is Payload {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const metrics = ["cxc", "cxp", "banks", "revenue", "costs"];
const families = { revenue: ["sale", "sale_credit"], costs: ["purchase", "purchase_credit"] };

function validSources(metric: unknown, rows: unknown): boolean {
  if (metric !== "revenue" && metric !== "costs") return false;
  if (!Array.isArray(rows) || !rows.length || rows.length > 50) return false;
  const seen = new Set<string>();
  for (const row of rows) {
    if (!object(row) || Object.keys(row).length !== 2 || typeof row.kind !== "string" ||
      !families[metric].includes(row.kind) || typeof row.source !== "string" || !uuid.test(row.source)) return false;
    const key = row.kind + ":" + row.source.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

function count(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 2147483647;
}

function validOrigin(value: unknown, org: string, period: string) {
  if (!object(value) || Object.keys(value).length !== 9 || value.org !== org || value.period !== period ||
    !validDay(value.cutoff) || value.cutoff > period || typeof value.asOf !== "string" ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(value.asOf) ||
    !validDay(value.asOf.slice(0, 10)) || !Number.isFinite(Date.parse(value.asOf))) return false;
  const { sources, covered, unacknowledged, incomplete, expected } = value;
  if (!count(sources) || !count(covered) || !count(unacknowledged) || !count(incomplete) ||
    sources !== covered + unacknowledged + incomplete || !object(expected) || Object.keys(expected).length !== 5) return false;
  return metrics.every(key => {
    const n = expected[key];
    return n === null || (typeof n === "number" && Number.isSafeInteger(Math.round(n * 100)) &&
      Math.round(n * 100) / 100 === n);
  });
}

// Consultar saldos, compartir un corte y cotejar fuentes son acciones excluyentes.
// Ninguna acepta campos de facturas, datos personales ni enlaces de descarga.
export function validMonthly(value: unknown, org: string) {
  if (!object(value) || value.monthly !== true || !validDay(value.period)) return false;
  const size = Object.keys(value).length;
  return size === 2 || (size === 3 && validOrigin(value.origin, org, value.period)) ||
    (size === 4 && validSources(value.metric, value.sources));
}
