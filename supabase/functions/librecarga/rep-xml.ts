import { parseCfdiFull, type ParsedCfdiFull } from "../sat-soap-sync/cfdi-full-parser.ts";
import { uuid, validDay } from "./event.ts";

const mib = 1024 * 1024;
const testMarker = /\b(sin\s+valor\s+fiscal|(?:documento|cfdi)\s+de\s+pruebas?|sandbox)\b|NoCertificado(?:SAT)?\s*=\s*["'](?:20001|30001)000000/i;
type Rep = { uuid: string; xml: string; datos: ParsedCfdiFull };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Acotar también cargas sin Content-Length. El cliente sólo proporciona el
// XML y su UUID. Los campos de la Bóveda se obtienen con el parser del SAT.
export async function readRepBody(req: Request) {
  if (!req.body || !/^application\/json(?:\s*;|$)/i.test(req.headers.get("content-type") ?? "")) return null;
  let size = 0;
  const bounded = req.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > 7_000_000) throw new Error("LC_SIZE");
      controller.enqueue(chunk);
    },
  }));
  try {
    const bytes = await new Response(bounded).arrayBuffer();
    const body: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return record(body) ? body : null;
  } catch {
    return null;
  }
}

export function repInput(body: unknown, org: string, issuer: string) {
  if (!record(body) || Object.keys(body).length !== 3 || body.org !== org ||
      typeof body.referencia !== "string" || !uuid.test(body.referencia) ||
      !Array.isArray(body.documentos) || !body.documentos.length || body.documentos.length > 10) return null;

  const docs: Rep[] = [];
  const seen = new Set<string>();
  let totalBytes = 0;
  for (const raw of body.documentos) {
    if (!record(raw) || Object.keys(raw).length !== 2 || typeof raw.uuid !== "string" ||
        !uuid.test(raw.uuid) || typeof raw.xml !== "string") return null;
    const id = raw.uuid.toUpperCase();
    const xml = raw.xml;
    const size = new TextEncoder().encode(xml).length;
    totalBytes += size;
    if (seen.has(id) || size > mib || totalBytes > 5 * mib || /<!(?:DOCTYPE|ENTITY)|\u0000/i.test(xml) ||
        testMarker.test(xml)) return null;
    seen.add(id);

    let p: ParsedCfdiFull | null;
    try {
      p = parseCfdiFull(xml);
    } catch {
      return null;
    }
    if (!p || p.uuid !== id || p.tipoComprobante !== "P" || p.emisorRfc !== issuer ||
        !/^[A-ZÑ&]{3,4}\d{6}[0-9A-Z]{3}$/.test(p.receptorRfc) || !validDay(p.fecha) ||
        !validDay(p.fechaPago) || p.tipoCambioInvalido || p.moneda !== "MXN" || p.tipoCambio !== 1 ||
        !(p.total > 0) || !p.taxBreakdown || !p.relatedDocs?.length ||
        p.relatedDocs.some((d) => !uuid.test(d.idDocumento) || d.idDocumento === id ||
          !validDay(d.fechaPago) || !(d.impPagado > 0) || d.saldoInsolutoInconsistente ||
          d.equivalenciaDrInvalida)) return null;
    docs.push({ uuid: id, xml, datos: p });
  }
  return { p_org: org, p_ref: body.referencia, p_docs: docs };
}
