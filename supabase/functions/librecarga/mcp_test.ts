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
    body: JSON.stringify({ jsonrpc: "2.0", id: 11, method, params }),
  });

const call = (name: string, fields: unknown) =>
  request("tools/call", { name, arguments: fields });

test("MCP exige el Bearer de LibrePaq, verifica origen, versión y sólo permite POST", async () => {
  assert.equal((await mcp(new Request(endpoint), invoke)).status, 405);
  const invalid: [Record<string, string>, number, Invoke?][] = [
    [{ authorization: "Bearer " + "f".repeat(64) }, 401],
    [{ origin: "https://other.invalid" }, 403],
    [{ "content-length": "9999999" }, 413],
    [{}, 401, () => Promise.resolve({ data: null, error: "MCP_ACCESS" })],
    [{ "MCP-Protocol-Version": "wrong" }, 400],
  ];
  for (const [headers, status, handler = invoke] of invalid) {
    const response = await mcp(request("ping", {}, headers), handler);
    assert.equal(response.status, status, Object.keys(headers).join());
  }
  assert.equal(
    (await mcp(request("initialize", { protocolVersion: "2025-11-25" }), invoke)
      .then((r) => r.json())).result.serverInfo.name,
    "librepaq",
  );
  const note = new Request(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    }),
  });
  assert.equal((await mcp(note, invoke)).status, 202);
});

test("MCP 2026 incluye caché privada sin vigencia sólo en descubrimiento y listado", async () => {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": {},
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  for (const method of ["server/discover", "tools/list", "ping"]) {
    const modern = await mcp(
      request(method, { _meta: meta }, {
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": method,
      }),
      invoke,
    );
    const { result } = await modern.json();
    assert.equal(result.resultType, "complete");
    assert.equal(result.ttlMs, method === "ping" ? undefined : 0);
    assert.equal(result.cacheScope, method === "ping" ? undefined : "private");
    assert.equal(modern.headers.get("Cache-Control"), "no-store");

    const legacy = await mcp(request(method), invoke);
    const legacyResult = (await legacy.json()).result;
    assert.equal(legacyResult.ttlMs, undefined);
    assert.equal(legacyResult.cacheScope, undefined);
  }
});

test("Las herramientas nunca aprueban, resuelven dictámenes ni aceptan datos de otra empresa", async () => {
  let list = await mcp(request("tools/list"), invoke);
  assert.equal((await list.json()).result.tools.length, 24);
  const read: Invoke = () => Promise.resolve({ data: { scope: "read" } });
  list = await mcp(request("tools/list"), read);
  assert.equal((await list.json()).result.tools.length, 16);
  const args = {
    lineId: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    counterCode: "105.01",
  };
  for (
    const name of [
      "lp_aprobar",
      "lp_cerrar",
      "lp_dictaminar",
      "lp_declarar",
      "lp_preparar_poliza",
    ]
  ) {
    const response = await mcp(
      call(name, { ...args, company: "other" }),
      invoke,
    );
    assert.equal((await response.json()).error.code, -32602);
  }
  const denied = await mcp(call("lp_preparar_poliza", args), read);
  assert.equal((await denied.json()).error.code, -32602);
  const report = await mcp(
    call("lp_consultar_estados", { year: 2026, fromMonth: 1, toMonth: 11 }),
    invoke,
  );
  assert.deepEqual((await report.json()).result.structuredContent.lines, []);
  const id = crypto.randomUUID();
  const prepared = await mcp(
    call("lp_preparar_poliza", args),
    (hash, action, fields) => {
      if (action === "access") return invoke(hash, action, fields);
      assert.equal(action, "preparar_poliza");
      assert.deepEqual(fields, args);
      return Promise.resolve({ data: { id } });
    },
  );
  const link = (await prepared.json()).result.structuredContent.url;
  assert.equal(
    link,
    "https://librepaq.com/propuestas-mcp?mcp=" + id,
  );
  const failed = await mcp(
    call("lp_preparar_poliza", args),
    (hash, action, fields) =>
      action === "access"
        ? invoke(hash, action, fields)
        : Promise.resolve({ data: null, error: "privado" }),
  );
  const result = (await failed.json()).result;
  assert(result.isError);
  assert(!JSON.stringify(result).includes("privado"));
});

test("La recepción funciona con lectura y el libro reconstruido exige identificación", async () => {
  const args = { year: 2026, month: 1 };
  const read: Invoke = (_, action, fields) => {
    if (action === "access") {
      return Promise.resolve({ data: { scope: "read" } });
    }
    assert.equal(action, "recepcion_bancaria");
    assert.deepEqual(fields, args);
    return Promise.resolve({
      data: {
        view: "reception",
        documents: [{ verifiedRows: 45, integrated: false }],
      },
    });
  };
  const response = await mcp(call("lp_recepcion_bancaria", args), read);
  const result = (await response.json()).result.structuredContent;
  assert.deepEqual(result.documents, [{ verifiedRows: 45, integrated: false }]);
  assert.equal(result.url, "https://librepaq.com/integraciones/librecarga");
  for (
    const invalid of [
      { ...args, book: "reconstructed" },
      { ...args, book: "traditional", bookId: crypto.randomUUID() },
      { ...args, book: "traditional", company: "otra" },
    ]
  ) {
    const denied = await mcp(call("lp_control_periodo", invalid), read);
    assert.equal((await denied.json()).error.code, -32602);
  }
});

test("MCP explica cómo reiniciar la conciliación cuando vence un cursor", async () => {
  const page = {
    year: 2026,
    book: "traditional",
    statementId: crypto.randomUUID(),
    version: 4,
  };
  const paged = { ...page, cursor: "a".repeat(64) + ":100" };
  const generic =
    "La versión cambió o venció. Actualiza el estado o recupera la solicitud original.";
  const cases = [
    {
      name: "lp_conciliacion_libro",
      action: "conciliacion_libro",
      args: paged,
      error: "MCP_VERSION",
      text:
        "La página quedó obsoleta. Vuelve a consultar la cobertura bancaria para identificar la versión vigente. Solicita la primera página de esa versión sin cursor.",
    },
    {
      name: "lp_conciliacion_libro",
      action: "conciliacion_libro",
      args: page,
      error: "MCP_VERSION",
      text: generic,
    },
    {
      name: "lp_consultar_solicitud",
      action: "consultar_solicitud",
      args: { id: crypto.randomUUID() },
      error: "MCP_VERSION",
      text: generic,
    },
    {
      name: "lp_conciliacion_libro",
      action: "conciliacion_libro",
      args: paged,
      error: "MCP_EVIDENCE",
      text: "Comprueba el estado verificado y el PDF en LibrePaq.",
    },
  ];

  for (const { name, action, args, error, text } of cases) {
    const response = await mcp(
      call(name, args),
      (digest, calledAction, fields) => {
        if (calledAction === "access") {
          return invoke(digest, calledAction, fields);
        }
        assert.equal(calledAction, action);
        assert.deepEqual(fields, args);
        return Promise.resolve({ data: null, error });
      },
    );
    const { result } = await response.json();
    assert.equal(result.isError, true);
    assert.deepEqual(result.content, [{ type: "text", text }]);
  }
});

test("MCP distingue la apertura pendiente y una moneda incompatible", async () => {
  const bookId = crypto.randomUUID();
  const read = await mcp(
    request("tools/call", {
      name: "lp_control_periodo",
      arguments: { year: 2026, month: 10, book: "reconstructed", bookId },
    }),
    (digest, action, fields) => {
      if (action === "access") return invoke(digest, action, fields);
      assert.equal(action, "control_periodo");
      return Promise.resolve({
        data: {
          view: "reconstruction",
          documents: [{
            reason:
              "Aprueba la apertura de la cuenta antes de importar al borrador.",
          }],
        },
      });
    },
  );
  const report = (await read.json()).result;
  assert.equal(
    report.structuredContent.documents[0].reason,
    "Aprueba la apertura de la cuenta antes de importar al borrador.",
  );
  assert.equal(
    report.structuredContent.url,
    "https://librepaq.com/integraciones/librecarga",
  );
  assert.deepEqual(
    JSON.parse(report.content[0].text),
    report.structuredContent,
  );

  const denied = await mcp(
    request("tools/call", {
      name: "lp_preparar_cruce_reconstruido",
      arguments: {
        year: 2026,
        bookId,
        statementId: crypto.randomUUID(),
        version: 2,
        requestId: crypto.randomUUID(),
        revision: 10,
        supportId: crypto.randomUUID(),
        parts: [{
          lineId: crypto.randomUUID(),
          movement: "origen-lab",
          nominal: "60.00",
          rate: "1",
        }],
      },
    }),
    (digest, action, fields) => {
      if (action === "access") return invoke(digest, action, fields);
      assert.equal(action, "preparar_cruce_reconstruido");
      return Promise.resolve({ data: null, error: "MCP_CURRENCY" });
    },
  );
  const result = (await denied.json()).result;
  assert.equal(result.isError, true);
  assert.match(
    result.content[0].text,
    /moneda de la partida contable es incompatible/,
  );
  assert.doesNotMatch(result.content[0].text, /ya está conciliada/);
});

test("MCP de estados omite las referencias bancarias también con clave manual", async () => {
  const res = await mcp(
    request("tools/call", {
      name: "lp_consultar_estados",
      arguments: { year: 2026, fromMonth: 8, toMonth: 8 },
    }),
    (_d, action) =>
      Promise.resolve({
        data: action === "access"
          ? { scope: "read" }
          : { lines: [{ reference: "PRIVADO", lineId: "l1" }] },
      }),
  );
  const body = await res.text();
  assert.ok(body.includes("l1") && !body.includes("PRIVADO"));
});

test("La referencia de Bóveda no contiene XML ni enlaces y requiere preparación", async () => {
  const uuid = crypto.randomUUID().toUpperCase();
  const name = "lp_preparar_xml_librecarga";
  const expected = { uuid, referencia: crypto.randomUUID(), folio: "939", vence: "2026-08-04T10:25:00Z" };
  const response = await mcp(call(name, { uuid }), (hash, action, fields) => {
    if (action === "access") return invoke(hash, action, fields);
    assert.deepEqual(fields, { uuid });
    assert.equal(action, "preparar_xml_librecarga");
    return Promise.resolve({ data: { ...expected, xml: "<cfdi/>", url: "privada", sello: "omitido" } });
  });
  const { result } = await response.json();
  assert.deepEqual(result.structuredContent, expected);
  assert.deepEqual(JSON.parse(result.content[0].text), expected);
  const read: Invoke = () => Promise.resolve({ data: { scope: "read" } });
  assert.equal((await (await mcp(call(name, { uuid }), read)).json()).error.code, -32602);
  for (const bad of [{}, { uuid, company: "otra" }, { uuid: "937" }]) {
    assert.equal((await (await mcp(call(name, bad), invoke)).json()).error.code, -32602);
  }
});
