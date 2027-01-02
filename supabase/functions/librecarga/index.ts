import { readBoundedJson } from "./bounded-json.ts";
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { validDay, validEvent, uuid } from "./event.ts";
import { archivePdf, AttachmentError, readMultipart } from "./attachment.ts";
import { connectionReceipt, validStatus } from "./status.ts";
import { validMonthly } from "./monthly.ts";
import { receiveBankStatement, validCatalog } from "./bank.ts";
import { readRepBody, repInput } from "./rep-xml.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
const invalid = (error: string, status = 400) => json({ error }, status);
async function hashSecret(token: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function failed(error: { message: string; code?: string }) {
  const code = error.message.match(/^LC_[A-Z_]+/)?.[0];
  if (code === "LC_NOT_CONNECTED" || code === "LC_RFC_CHANGED") return invalid(code, 403);
  if (code || error.code === "23505") return invalid(code ?? "LC_CONFLICT", 409);
  return invalid("LC_UNAVAILABLE", 503);
}
type DbError = { message: string; code?: string };
async function pages(
  read: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: DbError | null }>,
) {
  const data: unknown[] = [];
  for (;;) {
    const page = await read(data.length, data.length + 499);
    if (page.error || !page.data) return { data: null, error: page.error ?? { message: "LC_CATALOG" } };
    data.push(...page.data);
    if (page.data.length < 500) return { data, error: null };
  }
}
async function catalogs(company: string) {
  const [accounts, parties, segments, mappings] = await Promise.all([
    pages((from, to) =>
      db.from("accounts").select("id,code,name,currency").eq("company_id", company).eq("is_affectable", true)
        .order("code").range(from, to)
    ),
    pages((from, to) =>
      db.from("third_parties").select("id,rfc,nombre,rol").eq("company_id", company).order("id").range(from, to)
    ),
    pages((from, to) =>
      db.from("business_segments").select("id,code,name").eq("company_id", company).eq("is_active", true).order(
        "code",
      ).range(from, to)
    ),
    pages((from, to) =>
      db.from("lc_mappings").select("key,account_id,segment_id").eq("company_id", company).order("key").range(
        from,
        to,
      )
    ),
  ]);
  for (const query of [accounts, parties, segments, mappings]) if (query.error) return failed(query.error);
  return json({
    accounts: accounts.data,
    parties: parties.data,
    segments: segments.data,
    mappings: mappings.data,
  });
}

async function details(company: string, period: string, metric: string, page: number) {
  if (!Number.isSafeInteger(page) || page < 0 || page > 100000) return invalid("LC_PAGE");
  const from = page * 50;
  if (metric === "exceptions") {
    const result = await db.from("lc_closing_exceptions")
      .select("event_id,kind,reference,day,uuid,reason,status,poliza_id")
      .eq("company_id", company).lte("day", period)
      .order("version", { ascending: false }).order("event_id").range(from, from + 50);
    return result.error ? failed(result.error) : json(result.data);
  }
  if (!["banks", "revenue", "costs", "cxc", "cxp"].includes(metric)) return invalid("LC_CATEGORY");
  const result = await db.rpc("lc_ledger", { p_company: company, p_period: period })
    .select("code,amount,day,reference,uuid,shipment,poliza_id,event_id")
    .eq("category", metric).neq("amount", 0).order("day", { ascending: false, nullsFirst: false })
    .order("poliza_id").order("code").order("amount").order("reference").order("shipment").order("uuid")
    .range(from, from + 50);
  return result.error ? failed(result.error) : json(result.data);
}
async function handle(req: Request) {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^.*\/librecarga(?=\/v1\/)/, "");
  const token = req.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) return invalid("LC_UNAUTHORIZED", 401);
  const hash = await hashSecret(token);
  const multipart = path === "/v1/events" && req.method === "POST" &&
    /^multipart\/form-data;/i.test(req.headers.get("content-type") ?? "");
  const bank = path === "/v1/bank-statements" && req.method === "POST";
  const rep = path === "/v1/rep-xml" && req.method === "POST";
  const dossier = path === "/v1/reconciliation-dossier" && req.method === "POST";
  const parseJson = !multipart && !bank && !rep && !dossier && req.method === "POST";
  if ((parseJson || rep) && Number(req.headers.get("content-length")) > 7_000_000) return invalid("LC_SIZE", 413);
  const body = parseJson ? await req.json().catch(() => null) : null;
  if (parseJson && !body) return invalid("LC_BODY");
  if (path === "/v1/connections" && req.method === "POST") {
    if (!uuid.test(body.org) || !validDay(body.cutoff) || !/^[a-f0-9]{32}$/.test(body.code)) {
      return invalid("LC_LINK");
    }
    const { data, error } = await db.rpc("lc_connect", {
      p_code: body.code,
      p_org: body.org,
      p_rfc: body.rfc,
      p_cutoff: body.cutoff,
      p_hash: hash,
    });
    return error ? failed(error) : json({ company: data });
  }
  const { data: link, error } = await db.from("lc_links")
    .select("company_id,org_id,rfc,cutoff,receive_suspended,companies!inner(rfc,librecarga_enabled)")
    .eq("token_hash", hash).eq("active", true).eq("companies.librecarga_enabled", true).maybeSingle();
  if (error) return failed(error);
  if (!link) return invalid("LC_NOT_CONNECTED", 403);
  const company = link.company_id;
  const record = Array.isArray(link.companies) ? link.companies[0] : link.companies;
  if (path === "/v1/connections/" + encodeURIComponent(company) && req.method === "DELETE") {
    const result = await db.rpc("lc_remote_revoke", { p_company: company, p_hash: hash });
    return result.error ? failed(result.error) : json({ revoked: true });
  }
  if (record?.rfc?.trim().toUpperCase() !== link.rfc) return invalid("LC_RFC_CHANGED", 403);
  if (dossier) {
    if (link.receive_suspended) return invalid("LC_SUSPENDED", 409);
    const evidence = await readBoundedJson(req, 200_000);
    if (!evidence || evidence.org !== link.org_id) return invalid("LC_DOSSIER_INPUT", 422);
    const result = await db.rpc("lc_store_reconciliation_dossier", {
      p_hash: hash, p_org: link.org_id, p_data: evidence,
    });
    if (result.error?.message === "LC_DOSSIER_INPUT") return invalid("LC_DOSSIER_INPUT", 422);
    return result.error ? failed(result.error) : json(result.data);
  }
  if (rep) {
    if (link.receive_suspended) return invalid("LC_SUSPENDED", 409);
    const input = repInput(await readRepBody(req), link.org_id, link.rfc);
    if (!input) return invalid("LC_REP_INPUT", 422);
    const result = await db.rpc("erp27_receive_reps", { p_hash: hash, ...input });
    return result.error ? failed(result.error) : json(result.data);
  }
  if (path === "/v1/xml-original" && req.method === "POST") {
    if (body.org !== link.org_id || !uuid.test(body.referencia) || !uuid.test(body.uuid) ||
        typeof body.receptor !== "string" || !/^[A-ZÑ&]{3,4}\d{6}[0-9A-Z]{3}$/.test(body.receptor)) {
      return invalid("LC_XML_INPUT", 422);
    }
    const result = await db.rpc("erp27_redeem_xml", {
      p_hash: hash, p_org: link.org_id, p_ref: body.referencia, p_invoice: body.uuid, p_receiver: body.receptor,
    });
    return result.error ? failed(result.error) : json(result.data);
  }
  if (path === "/v1/document-capabilities" && req.method === "GET") {
    const result = await db.rpc("erp27_document_capabilities", { p_hash: hash, p_org: link.org_id });
    if (result.error) return failed(result.error);
    return result.data ? json({ ...result.data, bankDocuments: 1, bankSettlementDate: 1 }) : invalid("LC_NOT_CONNECTED", 403);
  }
  if (path === "/v1/bank-preflight" && req.method === "POST") {
    if (link.receive_suspended) return invalid("LC_SUSPENDED", 409);
    const { org, from, to, ...bankInfo } = body;
    if (!validCatalog({ org, accounts: [bankInfo] }, link.org_id) || !validDay(from) || !validDay(to)) {
      return invalid("LC_INVALID_CATALOG", 422);
    }
    const preflight = req.headers.get("x-lc-bank-mode") === "document"
      ? "erp27_document_preflight"
      : "erp27_bank_preflight";
    const result = await db.rpc(preflight, {
      p_hash: hash, p_org: link.org_id, p_bank: bankInfo.bankId, p_bank_name: bankInfo.bank,
      p_last4: bankInfo.last4, p_currency: bankInfo.currency, p_from: from, p_to: to,
    });
    return result.error ? failed(result.error) : json(result.data);
  }
  if (path === "/v1/bank-accounts" && req.method === "POST") {
    if (link.receive_suspended) return invalid("LC_SUSPENDED", 409);
    if (!validCatalog(body, link.org_id)) return invalid("LC_INVALID_CATALOG", 422);
    const result = await db.rpc("erp27_publish_banks", {
      p_hash: hash, p_org: link.org_id, p_accounts: body.accounts,
    });
    return result.error ? failed(result.error) : json(result.data);
  }
  if (bank) {
    if (link.receive_suspended) return invalid("LC_SUSPENDED", 409);
    const result = await receiveBankStatement(db, hash, link.org_id, req, req.headers.get("x-lc-bank-mode") === "document");
    return result.error ? failed(result.error) : json(result.data);
  }
  // Sólo el vínculo activo autenticado puede recuperar su propio acuse.
  if (path === "/v1/connections" && req.method === "GET") return json(connectionReceipt(link));
  if (path === "/v1/status" && req.method === "POST") {
    if (!validStatus(body, link.org_id)) return invalid("LC_INVALID_REQUEST", 422);
    const result = await db.rpc("lc_status", {
      p_hash: hash,
      p_org: link.org_id,
      p_paused: body.paused,
      p_suspended: body.suspended,
      p_queued: body.queued,
      p_failed: body.failed,
      p_success: body.lastSuccessAt,
    });
    return result.error ? failed(result.error) : json(result.data);
  }
  if (path === "/v1/events" && req.method === "POST") {
    if (link.receive_suspended) return invalid("LC_SUSPENDED", 409);
    const { event, file } = multipart ? await readMultipart(req) : { event: body, file: undefined };
    if (!validEvent(event) || event.org !== link.org_id) return invalid("LC_INVALID_EVENT", 422);
    await archivePdf(db, company, link.org_id, event, file, async () => {
      // Una carga multipart puede durar más que el cambio de estado del vínculo.
      const current = await db.from("lc_links").select("receive_suspended,companies!inner(rfc,librecarga_enabled)")
        .eq("company_id", company).eq("token_hash", hash).eq("active", true).maybeSingle();
      if (current.error) throw new AttachmentError("LC_UNAVAILABLE", 503);
      if (!current.data) throw new AttachmentError("LC_NOT_CONNECTED", 403);
      const companies = current.data.companies;
      const owner = Array.isArray(companies) ? companies[0] : companies;
      if (!owner?.librecarga_enabled) throw new AttachmentError("LC_NOT_CONNECTED", 403);
      if (owner.rfc?.trim().toUpperCase() !== link.rfc) throw new AttachmentError("LC_RFC_CHANGED", 403);
      if (current.data.receive_suspended) throw new AttachmentError("LC_SUSPENDED", 409);
    });
    const result = await db.rpc("lc_receive", { p_hash: hash, p_event: event });
    return result.error ? failed(result.error) : json(result.data);
  }
  if (path === "/v1/catalogs" && req.method === "GET") return catalogs(company);
  if (path === "/v1/changes" && req.method === "GET") {
    const since = Number(url.searchParams.get("since"));
    if (!Number.isSafeInteger(since) || since < 0) return invalid("LC_CURSOR");
    const result = await db.from("lc_changes").select("seq,event_id,status,reason,poliza_id")
      .eq("company_id", company).gt("seq", since).order("seq").limit(250);
    return result.error ? failed(result.error) : json(result.data);
  }
  const id = path.replace(/^\/v1\/events\//, "");
  if (uuid.test(id) && req.method === "GET") {
    const result = await db.from("lc_proposals").select("id,status,reason,poliza_id")
      .eq("company_id", company).eq("id", id).maybeSingle();
    if (result.error) return failed(result.error);
    return result.data ? json(result.data) : invalid("LC_UNKNOWN_EVENT", 404);
  }
  if (path === "/v1/reconciliation" && req.method === "POST" && typeof body === "object" &&
    ("monthly" in body || "origin" in body || "sources" in body)) {
    if (!validMonthly(body, link.org_id)) return invalid("LC_MONTHLY_INVALID", 422);
    const args = { p_hash: hash, p_org: link.org_id, p_period: body.period };
    const result = body.sources
      ? await db.rpc("lc_monthly_sources", { ...args, p_metric: body.metric, p_sources: body.sources })
      : await db.rpc("lc_monthly_exchange", { ...args, p_origin: body.origin ?? null });
    return result.error ? failed(result.error) : json(result.data);
  }
  if (path === "/v1/reconciliation" && req.method === "POST" && validDay(body.period)) {
    if (body.metric) return details(company, body.period, body.metric, body.page ?? 0);
    const result = await db.rpc("lc_balances", { p_company: company, p_period: body.period });
    if (result.error) return failed(result.error);
    const { accounts: _accounts, ...balances } = result.data;
    return json(balances);
  }
  return invalid("LC_ROUTE", 404);
}
Deno.serve(async (req: Request) => {
  try {
    return await handle(req);
  } catch (error) {
    if (error instanceof AttachmentError) return invalid(error.message, error.status);
    return invalid("LC_UNAVAILABLE", 503);
  }
});
