// Lista cerrada de campos. Nunca serializar la fila del vínculo ni sus relaciones.
export function connectionReceipt(link: { company_id: string; org_id: string; cutoff: string; rfc: string }) {
  return { company: link.company_id, org: link.org_id, cutoff: link.cutoff, rfc: link.rfc };
}

type SourceStatus = {
  org: string;
  paused: boolean;
  suspended: boolean;
  queued: number;
  failed: number;
  lastSuccessAt: string | null;
};

function count(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 2147483647;
}

// El indicador técnico nunca acepta el contenido de una factura, un motivo
// de rechazo o campos adicionales enviados por el origen.
export function validStatus(value: unknown, org: string): value is SourceStatus {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 6) return false;
  const input = value as Partial<SourceStatus>;
  const at = input.lastSuccessAt;
  return input.org === org && typeof input.paused === "boolean" && typeof input.suspended === "boolean" &&
    count(input.queued) && count(input.failed) &&
    (at === null || (typeof at === "string" &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(at) &&
      Number.isFinite(Date.parse(at))));
}
