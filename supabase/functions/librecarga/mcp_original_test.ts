import { strict as assert } from "node:assert";
import { test } from "node:test";
import { type Invoke, mcp } from "../mcp-librepaq/handler.ts";

const token = "lp_mcp_" + "f".repeat(64);
const endpoint = "https://local.invalid/functions/v1/mcp-librepaq";
const headers = {
  authorization: "Bearer " + token,
  "content-type": "application/json",
};
const invoke: Invoke = (digest, action) => {
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.notEqual(digest, token.slice(7));
  return Promise.resolve({
    data: action === "access" ? { scope: "prepare" } : { lines: [] },
  });
};
const request = (method: string, params = {}, other = {}) =>
  new Request(endpoint, {
    method: "POST",
    headers: { ...headers, ...other },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 11,
      method,
      params,
    }),
  });

test("La referencia de Bóveda no contiene XML ni enlaces y requiere preparación", async () => {
  const uuid = crypto.randomUUID().toUpperCase();
  const name = "lp_preparar_xml_librecarga";
  const call = (args: unknown) => request("tools/call", { name, arguments: args });
  const expected = { uuid, referencia: crypto.randomUUID(), folio: "939", vence: "2026-08-04T10:25:00Z" };
  const response = await mcp(call({ uuid }), (hash, action, fields) => {
    if (action === "access") return invoke(hash, action, fields);
    assert.deepEqual(fields, { uuid });
    assert.equal(action, "preparar_xml_librecarga");
    return Promise.resolve({ data: { ...expected, xml: "<cfdi/>", url: "privada", sello: "omitido" } });
  });
  const { result } = await response.json();
  assert.deepEqual(result.structuredContent, expected);
  assert.deepEqual(JSON.parse(result.content[0].text), expected);
  const read: Invoke = () => Promise.resolve({ data: { scope: "read" } });
  assert.equal((await (await mcp(call({ uuid }), read)).json()).error.code, -32602);
  for (const bad of [{}, { uuid, company: "otra" }, { uuid: "937" }]) {
    assert.equal((await (await mcp(call(bad), invoke)).json()).error.code, -32602);
  }
});
