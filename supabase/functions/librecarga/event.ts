import type { BridgeEvent } from "./contract.ts";
const kinds = new Set([
  "sale",
  "purchase",
  "sale_credit",
  "purchase_credit",
  "receipt",
  "payment",
  "rep",
  "advance",
  "advance_refund",
  "advance_apply",
  "adjustment",
  "transfer",
  "commission",
  "commission_payment",
  "insurance",
  "accrual_cost",
  "accrual_income",
]);
export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export function validDay(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function numericFields(row: Record<string, unknown>, fields: string[]) {
  return fields.every(key => row[key] == null || Number.isFinite(row[key]));
}
function validData(d: unknown) {
  if (!record(d) || !validDay(d.date) || typeof d.currency !== "string" ||
      !["MXN", "USD", "EUR"].includes(d.currency) || !Number.isFinite(d.amount) ||
      typeof d.state !== "string" || !["active","pending","cancelled","excluded"].includes(d.state)) return false;
  if (![d.paymentOn,d.reclassifiedOn,d.cancelledOn,d.coveredOn].every(day => day == null || validDay(day))) return false;
  if (d.uuid != null && (typeof d.uuid !== "string" || !uuid.test(d.uuid))) return false;
  if (d.paymentId != null && (typeof d.paymentId !== "string" || !uuid.test(d.paymentId))) return false;
  if (d.xml != null && (typeof d.xml !== "string" || new TextEncoder().encode(d.xml).length > 5242880)) return false;
  if (![d.foreign,d.fiscalCancellationConfirmed].every(v=>v==null || typeof v==="boolean")) return false;
  if (![d.reference,d.support,d.bankId,d.targetBankId,d.rfc,d.thirdParty].every(v=>v==null || typeof v==="string")) return false;
  if (!numericFields(d,["rate","bankAmount","bankRate","targetAmount","fee","fx","advanceRate","advanceMxn","openAmount"])) return false;
  if (!numericFields(d,["originalAmount","coveredAmount"])) return false;
  if (d.commissions != null && (!Array.isArray(d.commissions) || !d.commissions.every(c =>
    record(c) && typeof c.source === "string" && Number.isFinite(c.amount)))) return false;
  if (d.supplierBatch != null && (!record(d.supplierBatch) || typeof d.supplierBatch.id !== "string" ||
    !Array.isArray(d.supplierBatch.applications))) return false;
  for (const rows of [d.applications, record(d.supplierBatch) ? d.supplierBatch.applications : null]) {
    if (rows != null && (!Array.isArray(rows) || !rows.every(a=>record(a) &&
        numericFields(a,["applied","amount","appliedMxn","rate"])))) return false;
  }
  return d.allocations == null || (Array.isArray(d.allocations) && d.allocations.every(a=>record(a) && Number.isFinite(a.amount)));
}

export function validEvent(event: unknown): event is BridgeEvent {
  if (!record(event) || typeof event.id !== "string" || !uuid.test(event.id) ||
    typeof event.org !== "string" || !uuid.test(event.org) ||
    typeof event.kind !== "string" || !kinds.has(event.kind) ||
    typeof event.source !== "string" || !event.source.trim() || event.source.length > 180 ||
    typeof event.version !== "number" || !Number.isSafeInteger(event.version) || event.version <= 0 ||
    (event.recoveryId != null && (typeof event.recoveryId !== "string" || !uuid.test(event.recoveryId)))) return false;
  const d = event.data;
  if (!record(d) || !validData(d)) return false;
  const review = d.invoiceReview;
  if (d.costCoverage != null && (event.kind !== "purchase" || !d.foreign || !Array.isArray(d.costCoverage) ||
    d.costCoverage.length > 5000 || new Set(d.costCoverage.map(x => x?.source)).size !== d.costCoverage.length ||
    !d.costCoverage.every(x => record(x) && typeof x.source === "string" && uuid.test(x.source) &&
      typeof x.review === "boolean" && ["MXN", "USD", "EUR"].includes(String(x.currency)) &&
      numericFields(x, ["original", "covered", "remaining"]) && (x.review ||
        [x.original, x.covered, x.remaining].every(n => typeof n === "number" && n >= 0 && n === Number(n.toFixed(2))) &&
        Math.round(Number(x.original) * 100) === Math.round(Number(x.covered) * 100) + Math.round(Number(x.remaining) * 100)))
  )) return false;
  if (review != null && (event.kind !== "purchase" || !d.foreign || !record(review) ||
    !validDay(review.serviceEnd) || !validDay(review.capturedOn) || typeof review.version !== "string" ||
    !/^\d+$/.test(review.version) || !["pending","supported"].includes(String(review.documentState)))) return false;
  if (d.bankEvidence != null && (!["receipt","payment"].includes(event.kind) ||
    !Array.isArray(d.bankEvidence) || !d.bankEvidence.every(x=>record(x) &&
      typeof x.line==="string" && uuid.test(x.line) && typeof x.allocation==="string" && uuid.test(x.allocation)
      && validDay(x.date) && typeof x.amount==="number" && Number.isFinite(x.amount) && x.amount>0 &&
      typeof x.currency==="string" && ["USD","MXN","EUR"].includes(x.currency)))) return false;
  const prior = d.priorMovement;
  return prior == null || (["advance","transfer"].includes(event.kind) && d.state === "cancelled" &&
    record(prior) && prior.state === "active" && !("priorMovement" in prior) && !prior.xml && validData(prior));
}
