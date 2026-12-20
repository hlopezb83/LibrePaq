import { strict as assert } from "node:assert";
import { test } from "node:test";
import { archivePdf, AttachmentError, readMultipart } from "./attachment.ts";
import type { BridgeEvent } from "./contract.ts";
import { validEvent } from "./event.ts";
import { MAX_PDF, pdfSupport } from "./pdf.ts";

type SupabaseClient = Parameters<typeof archivePdf>[0];

function samplePdf(marker = "A") {
  let body = "%PDF-1.7\n% " + marker + "\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>",
  ];
  const offsets = objects.map((value, n) => {
    const index = body.length;
    body += (n + 1) + " 0 obj\n" + value + "\nendobj\n";
    return String(index).padStart(10, "0") + " 00000 n \n";
  });
  return body + "xref\n0 4\n0000000000 65535 f \n" + offsets.join("") +
    "trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n" + body.length + "\n%%EOF\n";
}
const sample = new Blob([new Uint8Array(Array.from(samplePdf("\x00\xff\x04"), (char) => char.charCodeAt(0)))], {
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

test("El alta de un PDF debe releer y cotejar bytes privados aun con acuse correcto de Storage", async () => {
  const event = subject();
  event.data.support = (await pdfSupport(sample))!;
  let stored = new Blob([samplePdf("otro")], { type: "application/pdf" });
  const db = {
    from() {
      const query = { select: () => query, eq: () => query, maybeSingle: () => ({ data: null }) };
      return query;
    },
    storage: {
      from: (name: string) => {
        assert.equal(name, "librecarga-pdf");
        return {
          upload: () => ({ error: null }),
          download: (path: string, _: unknown, options: RequestInit) => {
            assert.equal(path, event.org + "/" + event.data.support!.slice(7) + ".pdf");
            assert.equal(options.cache, "no-store");
            return { data: stored };
          },
        };
      },
    },
  } as unknown as SupabaseClient;
  await assert.rejects(archivePdf(db, "a", event.org, event, sample), rejects(409));
  stored = sample;
  await archivePdf(db, "a", event.org, event, sample);
});

test("El receptor distingue tablas clásicas, referencias comprimidas e índices falsos", async () => {
  const wrap = (s: string) => new Blob([s], { type: "application/pdf" });
  assert.ok(await pdfSupport(wrap(samplePdf())));
  assert.ok(await pdfSupport(wrap("%PDF-1.7\n1 0 obj\n<< /Type /XRef >>\nendobj\nstartxref\n9\n%%EOF")));
  for (const body of [
    "%PDF-1.7\ntexto sin objetos\n%%EOF",
    samplePdf().replace(/startxref\n\d+/, "startxref\n99999"),
    samplePdf().replace(/startxref\n\d+/, "startxref\n10"),
  ]) assert.equal(await pdfSupport(wrap(body)), null);
});
