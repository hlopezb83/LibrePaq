import { jsonResponse } from '../_shared/admin-edge-auth.ts';
import {
  mapAudit,
  maskEmailValue,
  maskEmailsInMetadata,
  resolveCompanyRole,
  type CallerContext,
  type SupabaseClient,
  type WorkspaceInvitesReqBody
} from './helpers.ts';
import { escapeLikePattern } from './member-guards.ts';

export async function handleAcceptPendingInvites(
  supabase: SupabaseClient,
  ctx: CallerContext,
  emailConfirmedAt: string | undefined,
  nowIso: string,
  headers: Record<string, string>
): Promise<Response> {
  if (!ctx.email || !Boolean(emailConfirmedAt)) {
    return jsonResponse({ ok: true, acceptedCount: 0 }, 200, headers);
  }
  const { data: pending } = await supabase
    .from('workspace_members')
    .select('id')
    .ilike('email', escapeLikePattern(ctx.email))
    .eq('status', 'INVITADO');
  const ids = (pending || []).map((r: { id: unknown }) => String(r.id));
  if (ids.length > 0) {
    await supabase.from('workspace_members').update({ user_id: ctx.userId, status: 'ACTIVO', updated_at: nowIso }).in('id', ids);
    await supabase.from('company_member_access').update({ user_id: ctx.userId }).in('member_id', ids);
  }
  return jsonResponse({ ok: true, acceptedCount: ids.length }, 200, headers);
}

export async function handleListCompanyAudit(
  supabase: SupabaseClient,
  ctx: CallerContext,
  body: WorkspaceInvitesReqBody,
  headers: Record<string, string>
): Promise<Response> {
  const cid = String(body.companyId || '').trim();
  if (!cid) return jsonResponse({ ok: false, error: 'companyId requerido' }, 400, headers);
  const eff = await resolveCompanyRole(supabase, cid, ctx);
  if (!eff.role) return jsonResponse({ ok: false, error: 'Sin acceso a la empresa' }, 403, headers);
  const limit = Math.min(200, Math.max(1, Number(body.limit || 50)));
  const { data, error } = await supabase
    .from('company_audit_logs')
    .select('*')
    .eq('company_id', cid)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return jsonResponse({ ok: false, error: error.message }, 500, headers);
  const logs = (data || []).map(mapAudit);
  if (eff.isReadOnlyClient) {
    return jsonResponse(
      {
        ok: true,
        logs: logs.map((log: ReturnType<typeof mapAudit>) => ({
          ...log,
          actorEmail: maskEmailValue(log.actorEmail),
          metadata: maskEmailsInMetadata(log.metadata)
        }))
      },
      200,
      headers
    );
  }
  return jsonResponse({ ok: true, logs }, 200, headers);
}

export async function handleRecordCompanyAudit(
  supabase: SupabaseClient,
  ctx: CallerContext,
  body: WorkspaceInvitesReqBody,
  nowIso: string,
  headers: Record<string, string>
): Promise<Response> {
  const cid = String(body.companyId || '').trim();
  const auditAction = String(body.auditAction || '').trim();
  const entityType = String(body.entityType || '').trim();
  if (!cid || !auditAction || !entityType) {
    return jsonResponse({ ok: false, error: 'companyId, auditAction y entityType requeridos' }, 400, headers);
  }
  const eff = await resolveCompanyRole(supabase, cid, ctx);
  if (!eff.canWrite) return jsonResponse({ ok: false, error: 'Solo lectura: escritura bloqueada' }, 403, headers);
  const { data, error } = await supabase
    .from('company_audit_logs')
    .insert({
      id: `aud_${crypto.randomUUID().slice(0, 12)}`,
      company_id: cid,
      actor_user_id: ctx.userId,
      actor_email: ctx.email || 'usuario',
      action: auditAction,
      entity_type: entityType,
      entity_id: body.entityId ?? null,
      metadata: body.metadata ?? {},
      created_at: nowIso
    })
    .select()
    .single();
  if (error) return jsonResponse({ ok: false, error: error.message }, 500, headers);
  return jsonResponse({ ok: true, log: mapAudit(data) }, 200, headers);
}
