import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { mcp } from "./handler.ts";
import { loadMcpOAuth } from "./oauth.ts";

const oauth = loadMcpOAuth("lp");
const accounting = Deno.env.get("LP_MCP_ACCOUNTING_DISABLED") !== "true";

// Sólo se remite la huella a la RPC sin facultad para aprobar o emitir credenciales.
Deno.serve(async (req) => {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return new Response(null, { status: 503 });
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const local = Deno.env.get("LP_MCP_LOCAL_ORIGIN") ?? "";
  const base = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(local)
    ? local
    : "https://librepaq.com";
  try {
    const path = new URL(req.url).pathname;
    if (oauth?.matches(path)) {
      return await oauth.route(
        req,
        async (identity, action, args) => {
          const { data, error } = await db.rpc("erp27_mcp_oauth_call", {
            p_issuer: identity.issuer,
            p_subject: identity.subject,
            p_client: identity.client,
            p_prepare: identity.prepare,
            p_action: action,
            p_args: args,
          });
          return { data, error: error?.message };
        },
        "access",
        (grant, invoke) =>
          mcp(req, (_digest, action, args) => invoke(action, args), base, {
            ...grant,
            tools: oauth.toolDescriptors,
          }, accounting),
      );
    }
    if (path.includes("/oauth/")) return new Response(null, { status: 404 });
    return await mcp(req, async (digest, action, args) => {
      const { data, error } = await db.rpc("erp27_mcp_call", {
        p_digest: digest,
        p_tool: action,
        p_args: args,
      });
      return { data, error: error?.message };
    }, base, undefined, accounting);
  } catch {
    return new Response(null, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
});
