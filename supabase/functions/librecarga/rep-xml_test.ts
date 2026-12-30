import { strict as assert } from "node:assert";
import { test } from "node:test";
import { type Invoke, mcp } from "../mcp-librepaq/handler.ts";
import { readRepBody, repInput } from "./rep-xml.ts";

const org = crypto.randomUUID();
const issuer = "AAA010101AAA";
const referencia = crypto.randomUUID();
const uuid = "AAAAAAAA-0000-0000-0000-000000000001";
const invoice = "11111111-0000-0000-0000-000000000002";
const xml = `<c:Comprobante xmlns:c="http://www.sat.gob.mx/cfd/4" xmlns:p="http://www.sat.gob.mx/Pagos20"
  xmlns:t="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" TipoDeComprobante="P" Serie="P" Folio="6"
  NoCertificado="00001000000000000001" Fecha="2026-12-01T14:00:00" SubTotal="0" Total="0" Moneda="XXX" Sello="ejemplo">
  <c:Emisor Rfc="${issuer}" Nombre="Empresa"/><c:Receptor Rfc="BBB010101BB1" Nombre="Cliente" UsoCFDI="CP01"/>
  <c:Complemento>
    <p:Pagos Version="2.0">
      <p:Totales MontoTotalPagos="1706.38"/>
      <p:Pago FechaPago="2026-11-30T12:00:00" FormaDePagoP="03" Monto="100" MonedaP="USD" TipoCambioP="17.0638">
        <p:DoctoRelacionado IdDocumento="${invoice}" NumParcialidad="1" MonedaDR="USD"
          ImpPagado="100" ImpSaldoAnt="100" ImpSaldoInsoluto="0"/>
      </p:Pago>
    </p:Pagos>
    <t:TimbreFiscalDigital Version="1.1" SelloCFD="ejemplo" SelloSAT="ejemplo" UUID="${uuid}" NoCertificadoSAT="00001000000000000002"/>
  </c:Complemento>
</c:Comprobante>`;
const body = { org, referencia, documentos: [{ uuid: uuid.toLowerCase(), xml }] };
const endpoint = "https://local.invalid/functions/v1/librecarga/v1/rep-xml";
const headers = { "content-type": "application/json" };

test("Sólo el servidor obtiene el desglose de Pagos 2.0, con el mismo parser de la descarga SAT", async () => {
  const req = new Request(endpoint, { method: "POST", headers, body: JSON.stringify(body) });
  const input = repInput(await readRepBody(req), org, issuer);
  assert.equal(input?.p_ref, referencia);
  assert.equal(input?.p_org, org);
  assert.equal(input?.p_docs.length, 1);
  const rep = input?.p_docs[0];
  assert.equal(rep?.uuid, uuid);
  assert.equal(rep?.xml, xml);
  assert.equal(rep?.datos.fechaPago, "2026-11-30");
  assert.equal(rep?.datos.moneda, "MXN");
  assert.equal(rep?.datos.total, 1706.38);
  assert.equal(rep?.datos.uuidRelacionado, invoice);
  assert.equal(rep?.datos.relatedDocs?.[0]?.pagoTipoCambio, 17.0638);
});

test("Rechaza la carga entera ante documento de prueba, ajeno, duplicado, ambiguo o incompleto", () => {
  for (const bad of [
    xml.replace(issuer, "BBB010101BB1"),
    xml.replace(uuid, invoice),
    xml.replace('"P"', '"I"'),
    xml.replace("17.0638", "0"),
    xml.replace("2026-11-30", "2026-11-31"),
    xml.replace("00001000000", "30001000000"),
    xml.replace("00001000000", "20001000000"),
    xml.replace("Empresa", "CFDI de prueba"),
    xml.replace("Empresa", "SIN VALOR FISCAL"),
    xml.replace("Empresa", "sandbox"),
    "<!DOCTYPE test>" + xml,
    xml.replace('ImpPagado="100"', 'ImpPagado="80"'),
    xml.replace(invoice, uuid),
    xml + "á".repeat(524288),
  ]) {
    assert.equal(repInput({ ...body, documentos: [{ uuid, xml: bad }] }, org, issuer), null);
  }
  for (const bad of [
    { ...body, org: crypto.randomUUID() },
    { ...body, company: "ajena" },
    { ...body, referencia: "inválida" },
    { ...body, documentos: [] },
    { ...body, documentos: [...body.documentos, { uuid, xml }] },
    { ...body, documentos: [{ uuid, xml, datos: {} }] },
    { ...body, documentos: Array(11).fill({ uuid, xml }) },
  ]) assert.equal(repInput(bad, org, issuer), null);
});

test("El límite también aplica a cuerpos sin Content-Length y UTF-8 inválido", async () => {
  for (const payload of [new Uint8Array([34, 128, 34]), new Uint8Array(7_000_001), "{"]) {
    const req = new Request(endpoint, { method: "POST", headers, body: payload });
    assert.equal(await readRepBody(req), null);
  }
});

test("Autorizar exige escritura y confirmación explícita. MCP sólo devuelve referencia, UUID y plazo", async () => {
  const call = async (args: unknown, permission = "prepare") => {
    const req = new Request("https://local.invalid/functions/v1/mcp-librepaq", {
      method: "POST",
      headers: { ...headers, authorization: "Bearer lp_mcp_" + "f".repeat(64) },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "lp_autorizar_reps_librecarga", arguments: args },
      }),
    });
    const invoke: Invoke = (_hash, action, fields) => {
      if (action === "access") return Promise.resolve({ data: { scope: permission } });
      assert.equal(action, "autorizar_reps_librecarga");
      assert.deepEqual(fields, { uuids: [uuid], confirmar: true });
      return Promise.resolve({ data: { referencia, vence: "2026-12-31", xml, secret: "omitido", uuids: [xml] } });
    };
    return (await mcp(req, invoke)).json();
  };
  const valid = { uuids: [uuid.toLowerCase()], confirmar: true };
  const expected = { referencia, uuids: [uuid], vence: "2026-12-31" };
  const { result } = await call(valid);
  assert.deepEqual(result.structuredContent, expected);
  assert.deepEqual(JSON.parse(result.content[0].text), expected);
  assert.equal((await call(valid, "read")).error.code, -32602);
  for (const bad of [
    { uuids: [uuid] },
    { ...valid, confirmar: false },
    { ...valid, confirmar: "true" },
    { ...valid, uuids: [uuid, uuid.toLowerCase()] },
    { ...valid, uuids: [] },
    { ...valid, uuids: [{}] },
    { ...valid, uuids: Array.from({ length: 11 }, () => crypto.randomUUID()) },
    { ...valid, org },
  ]) assert.equal((await call(bad)).error.code, -32602);
});
