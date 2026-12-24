import type { SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { AttachmentError } from "./attachment.ts";
import { uuid, validDay } from "./event.ts";
import { MAX_PDF, pdfSupport } from "./pdf.ts";

type Statement = {
  id: string;
  org: string;
  bankId: string;
  currency: "MXN" | "USD";
  from: string;
  to: string;
  support: string;
  version: number;
  status: "received" | "review" | "verified" | "withdrawn";
  opening?: number;
  closing?: number;
  lines?: Array<
    {
      id: string;
      date: string;
      settlementDate?: string;
      reference: string;
      description: string;
      amount: number;
      page: number;
    }
  >;
};

function onlyKeys(
  value: unknown,
  keys: string[],
): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every((k) => keys.includes(k));
}
function amount(value: unknown): value is number {
  return typeof value === "number" && Math.abs(value) < 1e12 &&
    Number(value.toFixed(2)) === value;
}
function text(value: unknown, length: number): value is string {
  return typeof value === "string" && value.length <= length &&
    !value.includes("\0");
}
function id(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}
export function validCatalog(
  input: unknown,
  org: string,
): input is { org: string; accounts: unknown[] } {
  if (
    !onlyKeys(input, ["org", "accounts"]) || input.org !== org ||
    !Array.isArray(input.accounts) || input.accounts.length > 100
  ) return false;
  const ids = new Set<string>();
  for (const row of input.accounts) {
    if (
      !onlyKeys(row, ["bankId", "bank", "currency", "last4"]) ||
      !id(row.bankId) || row.bankId !== row.bankId.toLowerCase() ||
      ids.has(row.bankId) ||
      (row.bank !== "BBVA" && row.bank !== "BASE") ||
      (row.currency !== "MXN" && row.currency !== "USD") ||
      typeof row.last4 !== "string" || !/^\d{4}$/.test(row.last4)
    ) return false;
    ids.add(row.bankId);
  }
  return true;
}
export function validStatement(s: unknown, org: string): s is Statement {
  const base = [
    "org",
    "bankId",
    "id",
    "currency",
    "from",
    "to",
    "support",
    "version",
    "status",
  ];
  if (
    !onlyKeys(s, [...base, "opening", "closing", "lines"]) ||
    s.org !== org || !id(s.id) || !id(s.bankId) ||
    (s.currency !== "MXN" && s.currency !== "USD") ||
    !validDay(s.from) || !validDay(s.to) || s.from.startsWith("0000") ||
    s.from > s.to ||
    Date.parse(s.to) - Date.parse(s.from) > 92 * 86400000 ||
    typeof s.support !== "string" || !/^sha256:[0-9a-f]{64}$/.test(s.support)
  ) return false;
  if (s.version === 1) return s.status === "received" && onlyKeys(s, base);
  if (
    typeof s.version !== "number" || !Number.isInteger(s.version) ||
    s.version < 2 || s.version > 2147483647 ||
    (s.status !== "review" && s.status !== "verified" &&
      s.status !== "withdrawn") ||
    !Array.isArray(s.lines) || s.lines.length > 5000 ||
    ("opening" in s && !amount(s.opening)) ||
    ("closing" in s && !amount(s.closing))
  ) return false;
  if (s.status === "withdrawn") {
    return s.lines.length === 0 && !("opening" in s || "closing" in s);
  }
  const ids = new Set<string>();
  let net = 0n;
  for (const line of s.lines) {
    if (
      !onlyKeys(line, [
        "id",
        "date",
        "settlementDate",
        "reference",
        "description",
        "amount",
        "page",
      ]) ||
      !id(line.id) || ids.has(line.id.toLowerCase()) || !validDay(line.date) ||
      line.date < s.from || line.date > s.to ||
      (line.settlementDate !== undefined && !validDay(line.settlementDate)) ||
      !text(line.reference, 512) || !text(line.description, 2048) ||
      !amount(line.amount) || line.amount === 0 ||
      typeof line.page !== "number" ||
      !Number.isSafeInteger(line.page) || line.page < 1 || line.page > 100000
    ) return false;
    ids.add(line.id.toLowerCase());
    net += BigInt(Math.round(line.amount * 100));
  }
  return s.status === "review" || (amount(s.opening) && amount(s.closing) &&
    BigInt(Math.round(s.opening * 100)) + net ===
      BigInt(Math.round(s.closing * 100)));
}

async function readStatement(req: Request, org: string) {
  const type = req.headers.get("content-type") ?? "";
  const multipart = /^multipart\/form-data;/i.test(type);
  if (!multipart && !/^application\/json(?:;|$)/i.test(type)) {
    throw new AttachmentError("LC_BODY", 415);
  }
  const limit = multipart ? MAX_PDF + 65536 : 7_000_000;
  if (!req.body) throw new AttachmentError("LC_BODY", 400);
  if (Number(req.headers.get("content-length")) > limit) {
    throw new AttachmentError("LC_SIZE", 413);
  }
  let size = 0;
  const body = new Response(
    req.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          size += chunk.byteLength;
          if (size > limit) throw new AttachmentError("LC_SIZE", 413);
          controller.enqueue(chunk);
        },
      }),
    ),
    { headers: req.headers },
  );
  try {
    let statement: unknown;
    let file: Blob | undefined;
    if (multipart) {
      const form = await body.formData();
      const source = form.get("statement");
      const pdf = form.get("file");
      if (
        [...form.keys()].length !== 2 || typeof source !== "string" ||
        !(pdf instanceof Blob)
      ) {
        throw new AttachmentError("LC_MULTIPART", 400);
      }
      if (source.length > 4096 || pdf.size > MAX_PDF) {
        throw new AttachmentError("LC_SIZE", 413);
      }
      file = pdf;
      statement = JSON.parse(source);
    } else {
      statement = await body.json();
    }
    if (
      !validStatement(statement, org) || (statement.version === 1) !== !!file
    ) {
      throw new AttachmentError("LC_INVALID_STATEMENT", 422);
    }
    if (file && await pdfSupport(file) !== statement.support) {
      throw new AttachmentError("LC_PDF_MISMATCH", 422);
    }
    return { statement, file };
  } catch (e) {
    if (e instanceof AttachmentError) throw e;
    throw new AttachmentError("LC_BODY", 400);
  }
}

export async function receiveBankStatement(
  db: SupabaseClient,
  hash: string,
  org: string,
  req: Request,
  documentary = false,
) {
  const { statement, file } = await readStatement(req, org);
  const receive = (probe: boolean) =>
    db.rpc(documentary ? "erp27_receive_document" : "erp27_receive_bank", {
      p_hash: hash,
      p_statement: statement,
      p_probe: probe,
    });
  if (file) {
    // Revalidar vínculo, piloto, banco y duplicados antes de guardar un solo byte.
    const probe = await receive(true);
    if (probe.error || !probe.data?.objectName) return probe;
    const bucket = db.storage.from("librecarga-bank");
    const path = probe.data.objectName;
    await bucket.upload(path, new Uint8Array(await file.arrayBuffer()), {
      contentType: "application/pdf",
      cacheControl: "0",
      upsert: false,
    });
    // Una entrega simultánea puede haber guardado el mismo original.
    const stored = await bucket.download(path, {}, { cache: "no-store" });
    if (stored.error || !stored.data) {
      throw new AttachmentError("LC_PDF_STORAGE", 503);
    }
    if (await pdfSupport(stored.data) !== statement.support) {
      throw new AttachmentError("LC_PDF_CONFLICT", 409);
    }
  }
  // El enlace puede revocarse durante la transferencia. SQL vuelve a validarlo.
  return await receive(false);
}
