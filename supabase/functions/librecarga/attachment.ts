import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import type { BridgeEvent } from "./contract.ts";
import { MAX_PDF, pdfSupport } from "./pdf.ts";

const MAX_EVENT = 512 * 1024;
export class AttachmentError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function readMultipart(req: Request) {
  const limit = MAX_PDF + MAX_EVENT + 4096;
  if (Number(req.headers.get("content-length")) > limit) throw new AttachmentError("LC_SIZE", 413);
  if (!req.body) throw new AttachmentError("LC_BODY", 400);
  let bytes = 0;
  const stream = req.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > limit) throw new AttachmentError("LC_SIZE", 413);
        controller.enqueue(chunk);
      },
    }),
  );
  try {
    const form = await new Response(stream, { headers: req.headers }).formData();
    const event = form.get("event");
    const file = form.get("pdf");
    if (Array.from(form.keys()).length !== 2 || typeof event !== "string" || !(file instanceof Blob)) {
      throw new AttachmentError("LC_MULTIPART", 400);
    }
    if (file.size > MAX_PDF || new TextEncoder().encode(event).length > MAX_EVENT) {
      throw new AttachmentError("LC_SIZE", 413);
    }
    const parsed: unknown = JSON.parse(event);
    return { event: parsed, file };
  } catch (error) {
    if (error instanceof AttachmentError) throw error;
    throw new AttachmentError("LC_MULTIPART", 400);
  }
}

export async function archivePdf(
  db: SupabaseClient,
  company: string,
  org: string,
  event: BridgeEvent,
  file?: Blob,
  beforeUpload?: () => Promise<void>,
) {
  const data = event.data;
  const purchase = event.kind === "purchase" || event.kind === "purchase_credit";
  if (data.foreign != null && (typeof data.foreign !== "boolean" || data.foreign && !purchase)) {
    throw new AttachmentError("LC_INVALID_EVENT", 422);
  }
  if (!purchase || !data.foreign || data.state !== "active") {
    if (file) throw new AttachmentError("LC_PDF_UNEXPECTED", 422);
    return;
  }
  if (data.xml || data.uuid) throw new AttachmentError("LC_PDF_MISMATCH", 422);
  if (!file) {
    if (data.support != null) throw new AttachmentError("LC_PDF_REQUIRED", 422);
    data.issue ||= "Falta el PDF original del proveedor extranjero. Adjunta el documento y reprocesa.";
    return;
  }
  const hash = await pdfSupport(file);
  if (!hash || hash !== data.support) {
    throw new AttachmentError("LC_PDF_MISMATCH", 422);
  }
  // Nunca utilizar el nombre del fichero ni permitir que una repetición sustituya el original.
  const previous = await db.from("lc_proposals").select("support:data->>support")
    .eq("id", event.id).eq("company_id", company).maybeSingle();
  if (previous.error) throw new AttachmentError("LC_UNAVAILABLE", 503);
  if (previous.data && previous.data.support !== hash) throw new AttachmentError("LC_EVENT_CONFLICT", 409);
  await beforeUpload?.();
  const bucket = db.storage.from("librecarga-pdf");
  const path = org + "/" + hash.slice(7) + ".pdf";
  await bucket.upload(path, new Uint8Array(await file.arrayBuffer()), {
    contentType: "application/pdf",
    cacheControl: "0",
    upsert: false,
  });
  // Confirmar los bytes privados incluso tras un alta exitosa. Una entrega simultánea
  // o una respuesta perdida sólo se recupera si hay una copia idéntica en el destino.
  const stored = await bucket.download(path, {}, { cache: "no-store" });
  if (stored.error || !stored.data) throw new AttachmentError("LC_PDF_STORAGE", 503);
  if (await pdfSupport(stored.data) !== hash) throw new AttachmentError("LC_PDF_CONFLICT", 409);
}
