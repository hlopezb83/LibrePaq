import { strict as assert } from "node:assert";
import { test } from "node:test";
import { archivePdf, AttachmentError, readMultipart } from "./attachment.ts";
import type { BridgeEvent } from "./contract.ts";
import { validEvent } from "./event.ts";
import { MAX_PDF, pdfSupport } from "./pdf.ts";

type SupabaseClient = Parameters<typeof archivePdf>[0];

const sample = new Blob(["%PDF-1.7\n", new Uint8Array([0, 255, 4, 0, 13, 10]), "%%EOF\n"], {
  type: "application/pdf",
});
const subject = (): BridgeEvent => ({
  id: crypto.randomUUID(),
  org: crypto.randomUUID(),
  kind: "purchase",
  version: 1,
  source: crypto.randomUUID(),
  data: {
    state: "active",
    foreign: true,
    currency: "USD",
    rate: 18.5,
    amount: 2000,
    reference: "INV-1",
    date: "2026-11-22",
  },
});
const request = (form: FormData) => new Request("https://local.invalid/v1/events", { method: "POST", body: form });
const rejects = (status: number) => (error: unknown) => error instanceof AttachmentError && error.status === status;

test("Multipart preserva incluso los octetos binarios y sólo acepta un evento con un original", async () => {
  const event = subject(), form = new FormData();
  event.data.support = (await pdfSupport(sample))!;
  form.append("event", JSON.stringify(event));
  form.append("pdf", sample, "privado.pdf");
  const result = await readMultipart(request(form));
  assert.deepEqual(result.event, event);
  assert.deepEqual(await result.file.arrayBuffer(), await sample.arrayBuffer());
  form.append("pdf", sample, "otro.pdf");
  await assert.rejects(readMultipart(request(form)), rejects(400));
  form.delete("pdf");
  await assert.rejects(readMultipart(request(form)), rejects(400));
});

test("El límite de 10 MiB aplica también a peticiones sin Content-Length", async () => {
  const form = new FormData();
  form.append("event", JSON.stringify(subject()));
  form.append("pdf", new Blob([new Uint8Array(MAX_PDF + 1)], { type: "application/pdf" }));
  const req = request(form);
  req.headers.delete("content-length");
  await assert.rejects(readMultipart(req), rejects(413));
});

test("Una referencia sola no acredita un original y la omisión sin huella requiere revisión", async () => {
  const event = subject();
  const db = {} as SupabaseClient;
  await archivePdf(db, "a", event.org, event);
  assert.match(event.data.issue!, /PDF original/);
  event.data.support = (await pdfSupport(sample))!;
  await assert.rejects(archivePdf(db, "a", event.org, event), rejects(422));
  event.data.state = "cancelled";
  await assert.rejects(archivePdf(db, "a", event.org, event, sample), rejects(422));
  await archivePdf(db, "a", event.org, event);
});

test("Una factura o nota con UUID sigue el flujo CFDI aunque el proveedor sea extranjero", async () => {
  const db = {} as SupabaseClient;
  for (const kind of ["purchase", "purchase_credit"] as const) {
    const event = subject();
    event.kind = kind;
    event.data.uuid = crypto.randomUUID();
    for (const pdf of [undefined, sample]) {
      await assert.rejects(archivePdf(db, "a", event.org, event, pdf), (err: unknown) =>
        rejects(422)(err) && err instanceof Error && err.message === "LC_PDF_MISMATCH");
    }
    event.data.foreign = false;
    event.data.xml = "<Comprobante/>";
    await archivePdf(db, "a", event.org, event);
    assert.equal(event.data.issue, undefined);
    await assert.rejects(archivePdf(db, "a", event.org, event, sample), rejects(422));
  }
});

test("Una interrupción de Storage se reintenta y un conflicto no sustituye el PDF", async () => {
  const event = subject();
  event.data.support = (await pdfSupport(sample))!;
  let stored: Blob | null = null;
  const db = {
    from() {
      const query = { select: () => query, eq: () => query, maybeSingle: () => ({ data: null }) };
      return query;
    },
    storage: {
      from: () => ({
        upload: (path: string, _bytes: Uint8Array, options: { upsert: boolean }) => {
          assert.equal(path, event.org + "/" + event.data.support!.slice(7) + ".pdf");
          assert.equal(options.upsert, false);
          return { error: { message: "Interrupción" } };
        },
        download: () => ({ data: stored }),
      }),
    },
  } as unknown as SupabaseClient;
  await assert.rejects(archivePdf(db, "a", event.org, event, sample), rejects(503));
  stored = new Blob(["%PDF-1.4\nOTRO\n%%EOF\n"], { type: "application/pdf" });
  await assert.rejects(archivePdf(db, "a", event.org, event, sample), rejects(409));
  stored = sample;
  await archivePdf(db, "a", event.org, event, sample);
});

test("Una suspensión durante la lectura del PDF impide escribir en Storage", async () => {
  const event = subject();
  event.data.support = (await pdfSupport(sample))!;
  const db = {
    from() {
      const query = { select: () => query, eq: () => query, maybeSingle: () => ({ data: null }) };
      return query;
    },
    storage: { from: () => assert.fail("No se debe abrir el bucket") },
  } as unknown as SupabaseClient;
  await assert.rejects(
    archivePdf(db, "a", event.org, event, sample, () => Promise.reject(new AttachmentError("LC_SUSPENDED", 409))),
    rejects(409),
  );
});

test("El receptor valida el evento completo antes de archivar o crear una propuesta", () => {
  const event = subject();
  assert.ok(validEvent(event));
  for (const bad of [null, [], { ...event, id: [event.id] }, { ...event, version: 0 },
    ...[{ amount: "35" }, { bankAmount: Infinity }, { date: "2026-02-30" }, { xml: [] }, { foreign: "true" },
      { allocations: [null] }, { applications: [{ applied: "25" }] }, { priorMovement: "invalid" }]
      .map(fields => ({ ...event, data: { ...event.data, ...fields } }))]) assert.equal(validEvent(bad), false);
});
