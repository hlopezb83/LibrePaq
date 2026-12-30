// Ejecutar desde LibrePaq con el directorio de LibreCarga como argumento.
// deno run --no-config --node-modules-dir=none --allow-read --allow-net=127.0.0.1 --allow-env supabase/tests/e2e-xml-librecarga.mjs ../LibreCarga
// Las tres Edge reales reciben HTTP por loopback. Las RPC y Storage son dobles
// en memoria. La validación SQL se ejecuta aparte en librecarga-mcp-xml.sql.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

assert.equal(Deno.args.length, 1, "Indica la carpeta de LibreCarga");
const local = "127.0.0.1";
const serve = Deno.serve;
const servers = [];
const listen = handler => {
  const server = serve({ hostname: local, port: 0, onListen() {} }, handler);
  servers.push(server);
  return "http://" + local + ":" + server.addr.port;
};
const org = "00000000-0000-0000-0000-000000000001";
const actor = crypto.randomUUID(), cliente = crypto.randomUUID(), uuid = crypto.randomUUID();
const company = "test-ag19", emisor = "AAA010101AAA", receptor = "BBB010101BB1";
const xml = '<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Folio="939" Fecha="2026-06-19T12:00:00" TipoDeComprobante="I" Moneda="USD" Total="26100.00">' +
  '<cfdi:Emisor Rfc="' + emisor + '"/><cfdi:Receptor Rfc="' + receptor + '"/><cfdi:Complemento>' +
  '<tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" UUID="' + uuid + '"/>' +
  '</cfdi:Complemento></cfdi:Comprobante>';
const digest = async value => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2, "0")).join("");
};
const huella = await digest(xml);
const object = "clientes/" + cliente + "/boveda-" + uuid + ".xml";
const cred = "a".repeat(64);
const linked = await digest(cred);
const json = data => Response.json(data);
const tickets = new Set(), docs = [], failures = [];
let blob, suspended = false, changed = false;
const api = listen(async req => {
  const { pathname, searchParams } = new URL(req.url);
  try {
    if (pathname === "/rest/v1/rpc/erp27_mcp_call") {
      const q = await req.json();
      if (q.p_tool === "access") return json({ scope: "prepare" });
      assert.equal(q.p_tool, "preparar_xml_librecarga");
      assert.deepEqual(q.p_args, { uuid });
      const referencia = crypto.randomUUID();
      tickets.add(referencia);
      return json({ referencia, uuid, folio: "939", vence: "2026-08-04T12:05:00Z" });
    }
    if (pathname === "/rest/v1/rpc/mcp_servicio") {
      const q = await req.json();
      if (q.p_accion === "contexto") return json({ preparar: true });
      if (q.p_accion === "conectado") return json({});
      if (q.p_accion === "ag19_expediente") {
        assert.deepEqual(q.p_datos, { cliente });
        return json({ cliente, documentos: docs.map(row => ({
          id: row.id, fecha: row.fecha_documento, bytes: row.tamano_bytes,
        })), facturas: [] });
      }
      assert.equal(q.p_accion, "ag19_archivo_contexto");
      assert.equal(q.p_datos.cliente, cliente);
      return json({ org, actor, rfcCliente: receptor });
    }
    if (pathname === "/rest/v1/lp_connections") {
      assert.equal(searchParams.get("org"), "eq." + org);
      return json({ org, company, credential: cred, rfc: emisor, state: "paused",
        suspended, remote_suspended: false, conciliacion_2027: true });
    }
    if (pathname === "/rest/v1/configuracion") return json([{ valor: emisor }]);
    if (pathname === "/rest/v1/lc_links") {
      assert.equal(searchParams.get("token_hash"), "eq." + linked);
      return json([{ org_id: org, company_id: company, source_paused: true, rfc: emisor, companies: { rfc: emisor } }]);
    }
    if (pathname === "/rest/v1/rpc/erp27_redeem_xml") {
      const q = await req.json();
      assert.equal(q.p_org, org);
      assert.equal(q.p_receiver, receptor);
      assert.equal(q.p_invoice, uuid);
      assert.equal(q.p_hash, linked);
      if (!tickets.delete(q.p_ref)) return Response.json({ message: "LC_XML_EXPIRED" }, { status: 409 });
      return json({ org, company, uuid, emisor, receptor, huella, fecha: "2026-06-19", folio: "939",
        xml: changed ? xml + " " : xml });
    }
    if (pathname === "/rest/v1/cliente_documentos") {
      if (req.method === "GET") {
        assert.equal(searchParams.get("cliente_id"), "eq." + cliente);
        assert.equal(searchParams.get("organization_id"), "eq." + org);
        return json(docs);
      }
      assert.equal(req.method, "POST");
      assert.equal(docs.length, 0);
      const row = await req.json();
      assert.equal(row.cliente_id, cliente);
      assert.equal(row.organization_id, org);
      assert.equal(row.uploaded_by, actor);
      assert.equal(row.archivo, object);
      docs.push({ ...row, id: crypto.randomUUID() });
      return json({ id: docs[0].id });
    }
    if (pathname === "/storage/v1/object/documentos/" + object) {
      if (req.method === "GET") return new Response(blob);
      assert.equal(req.method, "POST");
      assert.equal(blob, undefined);
      blob = await req.text();
      assert.ok(blob === xml);
      return json({ Key: object });
    }
    throw new Error("Ruta ajena al expediente");
  } catch (e) {
    failures.push([pathname.split("/").slice(0, 4).join("/"), e.name]);
    return new Response(null, { status: 500 });
  }
});
async function edge(path) {
  let address;
  Deno.serve = handler => (address = listen(handler));
  try { await import(path); } finally { Deno.serve = serve; }
  assert.ok(address);
  return address;
}
async function call(endpoint, prefix, name, args) {
  const res = await fetch(endpoint, { method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + prefix + "_mcp_" + "f".repeat(64) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.ok(!JSON.stringify(out).includes("<cfdi") && !JSON.stringify(out).includes(cred));
  assert.ok(out.result, name + " no disponible");
  return out.result;
}

try {
  Deno.env.set("SUPABASE_URL", api);
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "fixture-only");
  Deno.env.set("LP_MCP_LOCAL_ORIGIN", api);
  Deno.env.set("LC_MCP_LOCAL_ORIGIN", api);
  const ws = await edge(new URL("../functions/librecarga/index.ts", import.meta.url));
  Deno.env.set("LIBREPAQ_URL", ws + "/librecarga");
  const lp = await edge(new URL("../functions/mcp-librepaq/index.ts", import.meta.url));
  const lc = await edge(pathToFileURL(resolve(Deno.args[0], "supabase/functions/mcp-librecarga/index.ts")));
  const issue = async () => (await call(lp, "lp", "lp_preparar_xml_librecarga", { uuid })).structuredContent.referencia;
  const archive = referencia => call(lc, "lc", "lc_archivar_xml_boveda", { uuid, cliente, referencia });
  const ticket = await issue();
  suspended = true;
  assert.equal((await archive(ticket)).isError, true);
  assert.ok(tickets.has(ticket));
  suspended = false;
  const result = await archive(ticket);
  assert.deepEqual(failures, []);
  assert.equal(result.structuredContent.estado, "archivado");
  assert.equal(result.structuredContent.documento, docs[0].id);
  assert.equal((await archive(ticket)).isError, true);
  assert.equal((await archive(await issue())).structuredContent.estado, "existente");
  changed = true;
  assert.equal((await archive(await issue())).isError, true);
  assert.deepEqual(failures, []);
  assert.equal(docs.length, 1);
  const check = await call(lc, "lc", "lc_expediente_erp_anterior", { cliente });
  assert.equal(check.structuredContent.url, api + "/clientes/" + cliente + "?tab=documentos");
  assert.deepEqual(check.structuredContent.documentos, [
    { id: docs[0].id, fecha: "2026-06-19", bytes: new TextEncoder().encode(xml).length },
  ]);
  console.log("AG19 · 3 Edge locales · pausa conservada, suspensión, archivo único, reintento y XML alterado verificados");
} finally {
  if (failures.length) console.error(failures);
  await Promise.all(servers.map(s => s.shutdown()));
}
