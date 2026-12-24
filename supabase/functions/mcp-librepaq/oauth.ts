import { createRemoteJWKSet, customFetch, jwtVerify } from "npm:jose@6.2.18";

type Data = Record<string, unknown>;
type Reply = { data: Data | null; error?: string };
export type OAuthAccess = {
  profileId: string;
  write: boolean;
  challenge: string;
};
export type OAuthIdentity = {
  issuer: string;
  subject: string;
  client: string;
  prepare: boolean;
};

type OAuthConfig = {
  resource: string;
  issuer: string;
  jwks: string;
  client: string | string[];
  prepareEnabled: boolean;
};

function secureUrl(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" || url.username || url.password || url.search ||
    url.hash
  ) {
    throw new Error("Invalid OAuth URL");
  }
  return url;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim() === value &&
    value.length > 0 && value.length <= 400;
}

function deny(challenge: string, status = 401) {
  return new Response(null, {
    status,
    headers: { "Cache-Control": "no-store", "WWW-Authenticate": challenge },
  });
}

async function verifyToken(
  token: string,
  keys: ReturnType<typeof createRemoteJWKSet>,
  config: OAuthConfig,
  clients: ReadonlySet<string>,
) {
  try {
    const { payload } = await jwtVerify(token, keys, {
      algorithms: ["RS256", "ES256"],
      audience: config.resource,
      issuer: config.issuer,
      requiredClaims: ["sub", "exp", "iat"],
      maxTokenAge: "1 hour",
      clockTolerance: 5,
    });
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    const client = payload.client_id ?? payload.azp;
    if (
      !nonEmpty(payload.sub) || !nonEmpty(client) || !clients.has(client) ||
      (payload.azp !== undefined && payload.azp !== client) ||
      aud.length !== 1 || aud[0] !== config.resource || !nonEmpty(payload.scope)
    ) return null;
    return { client, subject: payload.sub, scopes: payload.scope.split(/\s+/) };
  } catch {
    return null;
  }
}

function authorizedProfile(access: Reply) {
  if (
    access.error || !nonEmpty(access.data?.profileId) ||
    (access.data.scope !== "read" && access.data.scope !== "prepare")
  ) return null;
  return {
    id: access.data.profileId,
    prepare: access.data.scope === "prepare",
  };
}

export function createOAuth(
  config: OAuthConfig,
  prefix: string,
  fetchKeys: typeof fetch = fetch,
) {
  const resource = secureUrl(config.resource);
  secureUrl(config.issuer);
  const keys = createRemoteJWKSet(secureUrl(config.jwks), {
    [customFetch]: fetchKeys,
  });
  const clients = new Set(
    Array.isArray(config.client) ? config.client : [config.client],
  );
  if (
    !clients.size || ![...clients].every(nonEmpty) ||
    !resource.pathname.endsWith("/oauth/mcp")
  ) {
    throw new Error("Invalid OAuth configuration");
  }

  const proofPath = resource.pathname + "/.well-known/oauth-protected-resource";
  const metadata = resource.origin + proofPath;
  const standardPath = "/.well-known/oauth-protected-resource" +
    resource.pathname;
  // El gateway público de Supabase puede entregar sólo el nombre de la función
  // y la ruta interna. El identificador OAuth siempre conserva la URL pública.
  const routeMethods = new Map([
    [resource.pathname, "POST"],
    [proofPath, "GET"],
    [standardPath, "GET"],
  ]);
  const gatewayPrefix = "/functions/v1";
  if (resource.pathname.startsWith(gatewayPrefix + "/")) {
    routeMethods.set(resource.pathname.slice(gatewayPrefix.length), "POST");
    routeMethods.set(proofPath.slice(gatewayPrefix.length), "GET");
  }
  const readScope = prefix + ".read";
  const prepareScope = prefix + ".prepare";
  const challenge = 'Bearer resource_metadata="' + metadata + '"';
  const invalid = challenge + ', error="invalid_token"';
  const scopes = config.prepareEnabled
    ? [readScope, prepareScope]
    : [readScope];

  return {
    matches(path: string) {
      return routeMethods.has(path);
    },
    async route(
      req: Request,
      call: (
        identity: OAuthIdentity,
        action: string,
        args: Data,
      ) => Promise<Reply>,
      context: string,
      serve: (
        grant: OAuthAccess,
        invoke: (action: string, args: Data) => Promise<Reply>,
      ) => Promise<Response>,
    ) {
      const path = new URL(req.url).pathname;
      const method = routeMethods.get(path);
      if (!method) return new Response(null, { status: 404 });
      const allow = {
        Allow: method + ", OPTIONS",
        "Cache-Control": "no-store",
      };
      if (req.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: allow });
      }
      if (req.method !== method) {
        return new Response(null, { status: 405, headers: allow });
      }
      if (method === "GET") {
        return Response.json({
          resource: config.resource,
          authorization_servers: [config.issuer],
          bearer_methods_supported: ["header"],
          scopes_supported: [readScope],
        }, { headers: { "Cache-Control": "public, max-age=60" } });
      }
      const token = /^Bearer ([\w.-]{1,8192})$/i.exec(
        req.headers.get("Authorization") ?? "",
      )?.[1];
      if (!token) return deny(challenge);
      const verified = await verifyToken(token, keys, config, clients);
      if (!verified) return deny(invalid);
      if (!verified.scopes.includes(readScope)) {
        return deny(
          challenge + ', error="insufficient_scope", scope="' + readScope + '"',
          403,
        );
      }
      const identity = {
        issuer: config.issuer,
        subject: verified.subject,
        client: verified.client,
        prepare: config.prepareEnabled &&
          verified.scopes.includes(prepareScope),
      };
      const invoke = (action: string, args: Data) =>
        call(identity, action, args);
      const profile = authorizedProfile(await invoke(context, { seen: true }));
      if (!profile) return deny(invalid);
      return serve({
        profileId: profile.id,
        write: identity.prepare && profile.prepare,
        challenge: invalid +
          ', error_description="Verifica el acceso en el ERP"',
      }, invoke);
    },
    toolDescriptors(
      tools: { annotations: { readOnlyHint: boolean }; _meta?: Data }[],
    ) {
      const profile = {
        name: prefix + "_perfil",
        description: "Identifica la cuenta autorizada para esta conexión.",
        inputSchema: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
        outputSchema: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        _meta: { "openai/profile": true },
      };
      return [...tools, profile].map((tool) => {
        const securitySchemes = [{
          type: "oauth2",
          scopes: tool.annotations.readOnlyHint ? [readScope] : scopes,
        }];
        return {
          ...tool,
          securitySchemes,
          _meta: { ...tool._meta, securitySchemes },
        };
      });
    },
  };
}

export function loadMcpOAuth(prefix: string) {
  const env = (key: string) =>
    Deno.env.get(prefix.toUpperCase() + "_MCP_OAUTH_" + key);
  const resource = env("RESOURCE");
  const issuer = env("ISSUER");
  const jwks = env("JWKS");
  const client = env("CLIENT_IDS")?.split(",").map((id) => id.trim()) ??
    env("CLIENT_ID");
  if (!resource || !issuer || !jwks || !client) return null;
  try {
    return createOAuth({
      resource,
      issuer,
      jwks,
      client,
      prepareEnabled: env("PREPARE") === "true",
    }, prefix);
  } catch {
    console.warn("Configuración MCP OAuth inválida");
    return null;
  }
}
