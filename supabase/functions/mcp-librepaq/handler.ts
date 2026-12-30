import { listTools, toolCall, withLinks } from "./tools.ts";
import type { OAuthAccess } from "./oauth.ts";

type Data = Record<string, unknown>;
type Result = { data: Data | null; error?: string };
export type Invoke = (
  hash: string,
  action: string,
  args: Data,
) => Promise<Result>;
type OAuthSession = OAuthAccess & {
  tools: (tools: ReturnType<typeof listTools>) => unknown[];
};
const modern = "2026-07-28";
const legacy = "2025-11-25";
const versions = [modern, legacy, "2025-06-18", "2025-03-26"];
const serverInfo = { name: "librepaq", version: "1.1.0" };
const capabilities = { tools: {} };
const MAX_BYTES = 16_384;

function object(value: unknown): value is Data {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function reportRows(value: unknown, columns: readonly string[]): Data[] {
  if (!Array.isArray(value)) return [];
  return value.filter(object).map((row) => {
    const projected: Data = {};
    for (const column of columns) {
      const cell = row[column];
      if (
        cell === null || typeof cell === "string" ||
        typeof cell === "number" || typeof cell === "boolean"
      ) projected[column] = cell;
    }
    return projected;
  });
}

function bankReport(data: Data): Data {
  // Ningún perfil necesita texto bancario para identificar una línea.
  return {
    periods: reportRows(data.periods, [
      "year",
      "month",
      "bankCode",
      "currency",
      "credits",
      "debits",
      "lines",
      "pending",
    ]),
    lines: reportRows(data.lines, [
      "lineId",
      "bankCode",
      "currency",
      "month",
      "year",
      "date",
      "credit",
      "debit",
      "matched",
      "statementId",
      "page",
    ]),
    ...(typeof data.total === "number" ? { total: data.total } : {}),
  };
}

async function body(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const buffer = new Uint8Array(MAX_BYTES);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    buffer.set(value, size);
    size += value.byteLength;
  }
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size)),
  );
}

async function hash(token: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(
    new Uint8Array(bytes),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

function safeError(code?: string, pagedBankReading = false) {
  switch (code) {
    case "MCP_REVIEW":
      return "Hay antecedentes o una solicitud pendiente. Revisa el registro en LibrePaq antes de preparar otra propuesta.";
    case "MCP_NARROW":
      return "El expediente es demasiado amplio. Consulta por UUID o por póliza.";
    case "MCP_PERIOD":
      return "El periodo está cerrado.";
    case "MCP_LINE":
      return "La partida bancaria cambió o ya está conciliada.";
    case "MCP_CURRENCY":
      return "La moneda de la partida contable es incompatible con la del estado bancario. Revisa la cuenta de origen.";
    case "MCP_ACCOUNT":
      return "Comprueba la cuenta bancaria y el código de la contracuenta.";
    case "MCP_EVIDENCE":
      return "Comprueba el estado verificado y el PDF en LibrePaq.";
    case "MCP_VERSION":
      return pagedBankReading
        ? "La página quedó obsoleta. Vuelve a consultar la cobertura bancaria para identificar la versión vigente. Solicita la primera página de esa versión sin cursor."
        : "La versión cambió o venció. Actualiza el estado o recupera la solicitud original.";
    case "MCP_LIMIT":
      return "Alcanzaste el límite de solicitudes pendientes. Revisa las existentes.";
    default:
      return "No se completó la solicitud. Verifica el acceso y los datos en LibrePaq.";
  }
}

/** HTTP sin sesiones ni SSE. El Bearer sólo sirve para este recurso. */
export async function mcp(
  req: Request,
  invoke: Invoke,
  base = "https://librepaq.com",
  oauth?: OAuthSession,
) {
  const origin = req.headers.get("Origin");
  if (origin !== null && origin !== base) {
    return new Response(null, { status: 403 });
  }
  const headers = {
    "Access-Control-Allow-Origin": base,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "Authorization, Content-Type, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
    "Cache-Control": "no-store",
    "Vary": "Origin",
  };
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  if (req.method !== "POST") {
    return new Response(null, {
      status: 405,
      headers: { ...headers, Allow: "POST, OPTIONS" },
    });
  }
  const unauthorized = () =>
    new Response(null, {
      status: 401,
      headers: { ...headers, "WWW-Authenticate": 'Bearer realm="LibrePaq"' },
    });
  const token = /^Bearer (lp_mcp_[a-f0-9]{64})$/i.exec(
    req.headers.get("Authorization") ?? "",
  )?.[1];
  if (!token && !oauth) return unauthorized();
  if (
    !/^application\/json(?:;|$)/i.test(req.headers.get("Content-Type") ?? "")
  ) return new Response(null, { status: 415, headers });
  if (Number(req.headers.get("Content-Length")) > MAX_BYTES) {
    return new Response(null, { status: 413, headers });
  }
  const q: unknown = await body(req).catch(() => null);
  const id =
    object(q) && (typeof q.id === "string" || Number.isSafeInteger(q.id))
      ? q.id
      : null;
  const fail = (code: number, message: string, status = 400, data?: Data) =>
    Response.json({ jsonrpc: "2.0", id, error: { code, message, data } }, {
      status,
      headers,
    });
  if (!object(q) || q.jsonrpc !== "2.0" || typeof q.method !== "string") {
    return fail(-32600, "Mensaje inválido");
  }
  const params = object(q.params) ? q.params : {};
  const protocol = req.headers.get("MCP-Protocol-Version");
  const meta = object(params._meta) ? params._meta : {};
  const current = protocol === modern;
  if (protocol && !versions.includes(protocol)) {
    return fail(-32022, "Versión no admitida", 400, { supported: versions });
  }
  if (
    (current ||
      meta["io.modelcontextprotocol/protocolVersion"] !== undefined) &&
    (!current || meta["io.modelcontextprotocol/protocolVersion"] !== modern ||
      !object(meta["io.modelcontextprotocol/clientInfo"]) ||
      !object(meta["io.modelcontextprotocol/clientCapabilities"]) ||
      req.headers.get("Mcp-Method") !== q.method ||
      (q.method === "tools/call" &&
        req.headers.get("Mcp-Name") !== params.name))
  ) {
    return fail(-32020, "Cabeceras y solicitud incompatibles");
  }
  const digest = token && !oauth ? await hash(token) : "";
  let write = oauth?.write ?? false;
  if (!oauth) {
    const ctx = await invoke(digest, "access", {
      seen: id !== null &&
        ["initialize", "server/discover", "tools/list", "tools/call", "ping"]
          .includes(q.method),
    });
    if (
      ctx.error || (ctx.data?.scope !== "read" && ctx.data?.scope !== "prepare")
    ) return unauthorized();
    write = ctx.data.scope === "prepare";
  }
  const result = (payload: Data) =>
    Response.json({
      jsonrpc: "2.0",
      id,
      result: current
        ? {
          ...payload,
          ...(q.method === "server/discover" || q.method === "tools/list"
            ? { ttlMs: 0, cacheScope: "private" }
            : {}),
          resultType: "complete",
          _meta: {
            ...(object(payload._meta) ? payload._meta : {}),
            "io.modelcontextprotocol/serverInfo": serverInfo,
          },
        }
        : payload,
    }, { headers });
  if (!("id" in q) && q.method.startsWith("notifications/")) {
    return new Response(null, { status: 202, headers });
  }
  if (id === null) return fail(-32600, "Se requiere id de solicitud");
  switch (q.method) {
    case "initialize": {
      const version = typeof params.protocolVersion === "string" &&
          versions.slice(1).includes(params.protocolVersion)
        ? params.protocolVersion
        : legacy;
      return result({ protocolVersion: version, capabilities, serverInfo });
    }
    case "server/discover":
      return result({ supportedVersions: versions, capabilities });
    case "ping":
      return result({});
    case "tools/list": {
      const tools = listTools(write);
      return result({ tools: oauth?.tools(tools) ?? tools });
    }
    case "tools/call": {
      if (
        params.name === "lp_perfil" && oauth &&
        (params.arguments === undefined ||
          object(params.arguments) &&
            Object.keys(params.arguments).length === 0)
      ) {
        const profile = { id: oauth.profileId };
        return result({
          structuredContent: profile,
          content: [{ type: "text", text: JSON.stringify(profile) }],
        });
      }
      const call = toolCall(params.name, params.arguments, write);
      if (!call) {
        return fail(-32602, "Herramienta o argumentos no permitidos", 200);
      }
      const response = await invoke(digest, call.action, call.data);
      const code = response.error ?? response.data?.error;
      if (code || !response.data) {
        const pagedBankReading = call.action === "conciliacion_libro" &&
          typeof call.data.cursor === "string";
        return result({
          isError: true,
          structuredContent: failure(code),
          ...(oauth && code === "MCP_OAUTH_ACCESS"
            ? { _meta: { "mcp/www_authenticate": [oauth.challenge] } }
            : {}),
          content: [{
            type: "text",
            text: safeError(
              typeof code === "string" ? code : undefined,
              pagedBankReading,
            ),
          }],
        });
      }
      const data = call.action === "consultar_estados"
        ? bankReport(response.data)
        : response.data;
      const output = call.action === "preparar_xml_librecarga"
        ? reportRows([data], ["referencia", "uuid", "folio", "vence"])[0]
        : call.action === "autorizar_reps_librecarga"
        ? {
          ...reportRows([data], ["referencia", "vence"])[0],
          uuids: call.data.uuids,
        }
        : withLinks(data, base);
      return result({
        structuredContent: output,
        content: [{ type: "text", text: JSON.stringify(output) }],
      });
    }
    default:
      return fail(-32601, "Método no admitido", 200);
  }
}

function failure(code: unknown) {
  const known = [
    "MCP_INPUT",
    "MCP_PERIOD",
    "MCP_LINE",
    "MCP_CURRENCY",
    "MCP_ACCOUNT",
    "MCP_EVIDENCE",
    "MCP_VERSION",
    "MCP_LIMIT",
    "MCP_ACCESS",
    "MCP_OAUTH_ACCESS",
    "MCP_NARROW",
    "MCP_REVIEW",
  ];
  const error = typeof code === "string" && known.includes(code)
    ? code
    : "MCP_ERROR";
  return {
    error,
    retryable: error === "MCP_LIMIT",
    nextAction: error === "MCP_VERSION"
      ? "refresh"
      : error === "MCP_LIMIT"
      ? "wait"
      : error === "MCP_NARROW"
      ? "narrow"
      : "review_in_erp",
  };
}
