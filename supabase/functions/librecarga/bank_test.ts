import { strict as assert } from "node:assert";
import { test } from "node:test";
import { receiveBankStatement, validCatalog, validStatement } from "./bank.ts";
import { AttachmentError } from "./attachment.ts";
import { MAX_PDF, pdfSupport } from "./pdf.ts";

const org = crypto.randomUUID();
test("El catálogo sólo acepta terminaciones y datos mínimos del vínculo", () => {
  const account = {
    bankId: crypto.randomUUID(),
    bank: "BASE",
    currency: "USD",
    last4: "0001",
  };
  assert(validCatalog({ org, accounts: [] }, org));
  assert(validCatalog({ org, accounts: [account] }, org));
  assert(!validCatalog({ org, accounts: [account] }, crypto.randomUUID()));
  assert(!validCatalog({ org, accounts: [account, account] }, org));
  assert(!validCatalog({ org, accounts: Array(101).fill(account) }, org));
  assert(!validCatalog({ org, accounts: [], extra: true }, org));
  for (
    const patch of [
      { bank: "otro" },
      { bankId: "abc" },
      { currency: "EUR" },
      { last4: "00001" },
      { last4: 1234 },
      { number: "12345678" },
    ]
  ) {
    assert(!validCatalog({ org, accounts: [{ ...account, ...patch }] }, org));
  }
});
const file = new Blob([
  "%PDF-1.7\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 1 >>\nstartxref\n9\n%%EOF\n",
], { type: "application/pdf" });
const statement = {
  org,
  id: crypto.randomUUID(),
  bankId: crypto.randomUUID(),
  from: "2026-11-01",
  to: "2026-11-30",
  currency: "USD",
  version: 1,
  status: "received",
  support: await pdfSupport(file),
};
const line = {
  id: crypto.randomUUID(),
  date: "2026-11-02",
  reference: "C-1",
  description: "Servicio",
  amount: -0.10,
  page: 1,
};
const review = { ...statement, version: 2, status: "review", lines: [line] };
const checked = { ...review, status: "verified", opening: 0.30, closing: 0.20 };
const url = "https://local.invalid/v1/bank-statements";
const send = (body: unknown) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
function upload(data: unknown = statement, pdf = file, extra = false) {
  const form = new FormData();
  form.append("statement", JSON.stringify(data));
  form.append("file", pdf, "../../wrong-company.pdf");
  if (extra) form.append("file", pdf);
  return new Request(url, { method: "POST", body: form });
}
const rejects = (status: number) => (err: unknown) =>
  err instanceof AttachmentError && err.status === status;
type Client = Parameters<typeof receiveBankStatement>[0];

test("Conserva la liquidación impresa al entregar el documento, incluso tras el fin del periodo", async () => {
  const doc = { ...checked, lines: [{ ...line, date: "2026-11-30", settlementDate: "2026-12-01" }] };
  assert(validStatement(doc, org));
  for (const settlementDate of ["2026-02-30", "", "01/12", null]) {
    assert(!validStatement({ ...doc, lines: [{ ...doc.lines[0], settlementDate }] }, org));
  }
  const db = {
    rpc(name: string, body: unknown) {
      assert.equal(name, "erp27_receive_document");
      assert.deepEqual(body, { p_hash: "h", p_statement: doc, p_probe: false });
      return { data: { accepted: true } };
    },
  } as unknown as Client;
  assert.deepEqual(await receiveBankStatement(db, "h", org, send(doc), true), { data: { accepted: true } });
});

test("La retirada viaja sin PDF, motivo, saldos ni líneas. Sólo SQL decide el acuse", async () => {
  const withdrawal = {
    ...statement,
    version: 5,
    status: "withdrawn",
    lines: [],
  };
  for (
    const patch of [
      { version: 1 },
      { lines: null },
      { lines: undefined },
      { lines: [line] },
      { reason: "otro" },
      { opening: 0 },
      { closing: 0 },
      { closing: null },
    ]
  ) assert(!validStatement({ ...withdrawal, ...patch }, org));
  const data = { ...withdrawal, receivedAt: "2026-12-20T09:00:00Z" };
  const db = {
    rpc(name: string, body: unknown) {
      assert.equal(name, "erp27_receive_bank");
      assert.deepEqual(body, {
        p_hash: "h",
        p_statement: withdrawal,
        p_probe: false,
      });
      return { data };
    },
  } as unknown as Client;
  const submit = (req: Request) => receiveBankStatement(db, "h", org, req);
  await assert.rejects(submit(upload(withdrawal)), rejects(422));
  assert.deepEqual((await submit(send(withdrawal))).data, data);
  assert.deepEqual((await submit(send(withdrawal))).data, data);
});

test("La versión, huella, cuenta, fechas, moneda y centavos forman parte del contrato bancario", () => {
  assert(validStatement(statement, org));
  assert(validStatement(review, org));
  assert(validStatement(checked, org));
  assert(
    validStatement({ ...checked, opening: 0, closing: 0, lines: [] }, org),
  );
  assert(validStatement({ ...review, opening: 80, closing: 2 }, org));
  assert(!validStatement({ ...statement }, crypto.randomUUID()));
  for (
    const wrong of [
      false,
      { ...statement, lines: [] },
      { ...statement, opening: 0 },
      { ...statement, status: "verified" },
      { ...review, id: "abc" },
      { ...review, bankId: "abc" },
      { ...review, from: "2026-02-29" },
      { ...review, currency: "EUR" },
      { ...review, support: "file://x" },
      { ...review, to: "2026-10-01" },
      { ...review, extra: true },
      { ...review, version: 1.1 },
      { ...review, status: "received" },
      { ...review, lines: [line, line] },
      { ...review, lines: [line, { ...line, id: line.id.toUpperCase() }] },
      { ...review, lines: Array(5001).fill(line) },
      { ...review, opening: null },
      { ...checked, closing: 0.19 },
      { ...checked, closing: undefined },
      { ...checked, opening: 0.3001 },
      { ...checked, lines: null },
    ]
  ) assert(!validStatement(wrong, org));
  for (
    const invalidLine of [
      { date: "2026-12-01" },
      { date: "2026-10-31" },
      { amount: 0 },
      { amount: 0.111 },
      { amount: 1e12 },
      { page: 0 },
      { page: 1.1 },
      { reference: null },
      { description: "\0" },
      { id: 11 },
      { extra: true },
    ]
  ) {
    assert(
      !validStatement({ ...review, lines: [{ ...line, ...invalidLine }] }, org),
    );
  }
  assert(
    validStatement({
      ...review,
      lines: [line, { ...line, id: crypto.randomUUID() }],
    }, org),
  );
});

test("Antes de tocar el almacén limita el cuerpo y exige el PDF original sólo en v1", async () => {
  const submit = (r: Request) =>
    receiveBankStatement({} as Client, "h", org, r);
  await assert.rejects(submit(send(statement)), rejects(422));
  await assert.rejects(submit(upload(review)), rejects(422));
  await assert.rejects(
    submit(upload({ ...statement, support: "sha256:" + "a".repeat(64) })),
    rejects(422),
  );
  await assert.rejects(submit(upload(statement, file, true)), rejects(400));
  await assert.rejects(
    submit(
      upload(statement, new Blob(["%PDF-1.7"], { type: "application/pdf" })),
    ),
    rejects(422),
  );
  await assert.rejects(
    submit(new Request(url, { method: "POST", body: "x" })),
    rejects(415),
  );
  const large = upload(
    statement,
    new Blob([new Uint8Array(MAX_PDF + 1)], { type: "application/pdf" }),
  );
  large.headers.delete("content-length");
  await assert.rejects(submit(large), rejects(413));
  const json = send(review);
  json.headers.set("content-length", "7000001");
  await assert.rejects(submit(json), rejects(413));
});

test("Preautoriza, verifica bytes y registra una vez. Ninguna URL o ruta proviene del cliente", async () => {
  const path = "derivada-en-sql.pdf";
  const ack = { ...statement, receivedAt: "2026-12-01T10:00:00Z" };
  let uploaded = 0, finals = 0, replay = false, denied = false;
  let stored: Blob | null = file;
  const db = {
    rpc(
      name: string,
      body: { p_hash: string; p_statement: unknown; p_probe: boolean },
    ) {
      assert.equal(name, "erp27_receive_bank");
      assert.equal(body.p_hash, "h");
      if (denied) return { error: { message: "LC_SUSPENDED" } };
      if (body.p_probe) return { data: replay ? ack : { objectName: path } };
      finals++;
      return { data: ack };
    },
    storage: {
      from(name: string) {
        assert.equal(name, "librecarga-bank");
        return {
          async upload(
            key: string,
            bytes: Uint8Array,
            options: { upsert: boolean },
          ) {
            assert.equal(key, path);
            assert.deepEqual(bytes, new Uint8Array(await file.arrayBuffer()));
            assert.equal(options.upsert, false);
            uploaded++;
            return { error: { statusCode: 409 } };
          },
          download(key: string) {
            assert.equal(key, path);
            return { data: stored };
          },
        };
      },
    },
  } as unknown as Client;
  const submit = () => receiveBankStatement(db, "h", org, upload());
  assert.deepEqual((await submit()).data, ack);
  replay = true;
  assert.deepEqual((await submit()).data, ack);
  denied = true;
  assert.equal((await submit()).error?.message, "LC_SUSPENDED");
  assert.equal(uploaded, 1);
  assert.equal(finals, 1);
  replay = denied = false;
  stored = null;
  await assert.rejects(submit(), rejects(503));
  stored = new Blob(["wrong"]);
  await assert.rejects(submit(), rejects(409));
  assert.equal(finals, 1);
  await receiveBankStatement(db, "h", org, send(review));
  assert.equal(finals, 2);
  assert.equal(uploaded, 3);
});
