import { exportJWK, generateKeyPair, SignJWT } from "npm:jose@6.2.18";
import { createOAuth } from "./oauth.ts";
import { mcp } from "./handler.ts";

const issuer = "https://id.example.test";
const client = "chatgpt-erp-lab";
const secondClient = "codex-erp-lab";
const resource = "https://mcp.example.test/functions/v1/mcp-librepaq/oauth/mcp";
const profileId = "4fd5183d-01ac-488f-9b84-d7a015923aad";
const secondProfile = "72499df9-9a3c-46eb-8138-aafef52128c2";
const context = "access";
const noteFromBank = "Referencia del banco con datos reservados";
const technicalLine = {
  lineId: "11111111-1234-1234-1234-111111111111",
  bankCode: "102.42",
  currency: "MXN",
  month: 1,
  year: 2026,
  date: "2026-01-05",
  credit: 80.12,
  debit: 0,
  matched: false,
  statementId: "22222222-1234-1234-1234-222222222222",
  page: 1,
};
const technicalPeriod = {
  year: 2026,
  month: 1,
  bankCode: "102.42",
  currency: "MXN",
  credits: 80.12,
  debits: 0,
  lines: 1,
  pending: 1,
};
const bankReport = {
  periods: [{ ...technicalPeriod, description: noteFromBank }],
  lines: [{
    ...technicalLine,
    reference: noteFromBank,
    description: noteFromBank,
    undocumented: { details: noteFromBank },
  }],
  total: 1,
  unreviewed: noteFromBank,
};
const bankParams = {
  name: "lp_consultar_estados",
  arguments: { year: 2026, fromMonth: 1, toMonth: 1 },
};

function equal(actual: unknown, expected: unknown) {
  if (actual !== expected) {
    throw new Error("Esperado " + expected + ", recibido " + actual);
  }
}

Deno.test("OAuth MCP descubre el recurso y valida audiencia, cliente, concesión y permisos", async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const publicJwk = {
    ...await exportJWK(publicKey),
    kid: "test-only",
    alg: "ES256",
    use: "sig",
  };
  const keys = () => Promise.resolve(Response.json({ keys: [publicJwk] }));
  const oauth = createOAuth(
    {
      resource,
      issuer,
      jwks: issuer + "/jwks",
      client: [client, secondClient],
      prepareEnabled: false,
    },
    "lp",
    keys,
  );
  const token = (
    audience: string | string[],
    scope: string,
    subject = "operator",
    clientId = client,
    exp = "10m",
  ) =>
    new SignJWT({ client_id: clientId, scope })
      .setProtectedHeader({ alg: "ES256", kid: "test-only", typ: "at+jwt" })
      .setIssuer(issuer).setAudience(audience).setSubject(subject).setIssuedAt()
      .setExpirationTime(exp).sign(privateKey);
  let calls = 0;
  let revoked = false;
  async function hit(req: Request) {
    return await oauth.route(
      req,
      async (user, action) => {
        calls++;
        if (revoked || user.subject !== "operator") {
          return {
            data: null,
            error: "MCP_OAUTH_ACCESS",
          };
        }
        equal(user.prepare, false);
        if (action === "consultar_estados") return { data: bankReport };
        equal(action, context);
        return {
          data: {
            profileId: user.client === client ? profileId : secondProfile,
            scope: "prepare",
          },
        };
      },
      context,
      (grant, invoke) =>
        mcp(
          req,
          (_digest, action, args) => invoke(action, args),
          "https://erp.example.test",
          {
            ...grant,
            tools: oauth.toolDescriptors,
          },
        ),
    );
  }
  const post = (
    bearer?: string,
    method = "tools/list",
    params = {},
    url = resource,
  ) => {
    const headers = new Headers({ "Content-Type": "application/json" });
    if (bearer) headers.set("Authorization", "Bearer " + bearer);
    return hit(
      new Request(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
  };

  const challenge = await post();
  equal(challenge.status, 401);
  const metadata = /resource_metadata="([^"]+)"/.exec(
    challenge.headers.get("WWW-Authenticate") ?? "",
  )?.[1];
  if (!metadata) throw new Error("Falta el recurso protegido");
  equal(oauth.matches(new URL(metadata).pathname), true);
  const proof = await (await hit(new Request(metadata))).json();
  equal(proof.resource, resource);
  equal(proof.authorization_servers[0], issuer);
  equal(proof.scopes_supported[0], "lp.read");

  for (
    const wrong of [
      await token("https://other-erp.example.test/oauth/mcp", "lp.read"),
      await token(
        [resource, "https://other-erp.example.test/oauth/mcp"],
        "lp.read",
      ),
      await token(resource, "lp.read", "operator", "other-client"),
      await token(resource, "lp.read", "operator", client, "30 seconds ago"),
    ]
  ) equal((await post(wrong)).status, 401);
  equal((await post(await token(resource, "lp.prepare"))).status, 403);
  equal(calls, 0);
  equal(
    (await post(await token(resource, "lp.read", "other-operator"))).status,
    401,
  );

  const valid = await token(resource, "lp.read lp.prepare");
  const listed = await post(valid);
  equal(listed.status, 200);
  const result = await listed.json();
  equal(result.result.tools.length > 1, true);
  for (const tool of result.result.tools) {
    equal(tool.securitySchemes[0].type, "oauth2");
    equal(tool._meta.securitySchemes[0].scopes[0], "lp.read");
    equal(tool.annotations.readOnlyHint, true);
  }
  equal(
    result.result.tools.find((tool: { name: string }) =>
      tool.name === "lp_perfil"
    )._meta["openai/profile"],
    true,
  );
  const params = { name: "lp_perfil", arguments: {} };
  const pathInterno = resource.replace("/functions/v1/", "/");
  const tokenInterno = await post(valid, "tools/call", params, pathInterno);
  equal((await tokenInterno.json()).result.structuredContent.id, profileId);
  for (const grant of [valid, await token(resource, "lp.read")]) {
    const response = await (await post(grant, "tools/call", params)).json();
    equal(response.result.structuredContent.id, profileId);
  }
  const second = await post(
    await token(resource, "lp.read", "operator", secondClient),
    "tools/call",
    params,
  );
  equal((await second.json()).result.structuredContent.id, secondProfile);
  const safe = (await (await post(valid, "tools/call", bankParams)).json())
    .result;
  equal(
    safe.content[0].text,
    JSON.stringify({
      periods: [technicalPeriod],
      lines: [technicalLine],
      total: 1,
      url: "https://erp.example.test/fiscal-bancos?tab=CONCILIACION",
    }),
  );
  equal(JSON.stringify(safe.structuredContent), safe.content[0].text);
  equal(JSON.stringify(safe).includes(noteFromBank), false);
  revoked = true;
  equal((await post(valid, "tools/call", params)).status, 401);
});

Deno.test("La clave manual conserva los identificadores y omite texto bancario", async () => {
  const reply = await mcp(
    new Request(resource.replace("/oauth/mcp", ""), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer lp_mcp_" + "f".repeat(64),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: bankParams,
      }),
    }),
    (_digest, action) =>
      Promise.resolve(
        action === context ? { data: { scope: "read" } } : { data: bankReport },
      ),
  );
  equal(reply.status, 200);
  const { result } = await reply.json();
  equal(result.structuredContent.lines[0].lineId, technicalLine.lineId);
  equal(
    result.structuredContent.lines[0].statementId,
    technicalLine.statementId,
  );
  equal("reference" in result.structuredContent.lines[0], false);
  equal(JSON.stringify(result).includes(noteFromBank), false);
  equal(result.structuredContent.total, 1);
  equal(JSON.stringify(result.structuredContent), result.content[0].text);
});

Deno.test("La ruta interna de Supabase conserva el recurso OAuth público", async () => {
  const oauth = createOAuth({
    resource,
    issuer,
    jwks: issuer + "/jwks",
    client,
    prepareEnabled: false,
  }, "lp");
  const url = new URL(resource);
  const nested = url.pathname.replace(/^\/functions\/v1/, "");
  const suffix = "/.well-known/oauth-protected-resource";
  const verification = async (path: string, method: string) =>
    oauth.route(
      new Request(url.origin + path, { method }),
      () =>
        Promise.reject(
          new Error("La ruta de descubrimiento no debe consultar permisos"),
        ),
      context,
      () =>
        Promise.reject(
          new Error("La ruta de descubrimiento no debe llamar MCP"),
        ),
    );

  equal(oauth.matches(nested), true);
  equal(oauth.matches(nested + suffix), true);
  equal(oauth.matches("/unexpected" + nested), false);
  const challenge = await verification(nested, "POST");
  equal(challenge.status, 401);
  equal(
    challenge.headers.get("WWW-Authenticate"),
    'Bearer resource_metadata="' + resource + suffix + '"',
  );
  const metadata = await verification(nested + suffix, "GET");
  equal(metadata.status, 200);
  equal((await metadata.json()).resource, resource);
  const preflight = await verification(nested, "OPTIONS");
  equal(preflight.status, 204);
  equal(preflight.headers.get("Allow"), "POST, OPTIONS");
  equal(
    (await verification(nested + suffix, "OPTIONS")).headers.get("Allow"),
    "GET, OPTIONS",
  );
  equal((await verification(nested + suffix, "POST")).status, 405);
  equal((await verification("/unexpected" + nested, "POST")).status, 404);
});
