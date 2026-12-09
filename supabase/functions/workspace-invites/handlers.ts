import { jsonResponse } from '../_shared/admin-edge-auth.ts';
import {
  handleAcceptPendingInvites,
  handleListCompanyAudit,
  handleRecordCompanyAudit
} from './audit-handlers.ts';
import {
  assertCompaniesBelongToWorkspace,
  isWorkspaceSocio,
  mapAccess,
  mapMember,
  maskEmailValue,
  maskEmailsInMetadata,
  resolveCompanyRole,
  VALID_ROLES,
  type CallerContext,
  type DespachoRole,
  type SupabaseClient,
  type WorkspaceInvitesReqBody
} from './helpers.ts';
import {
  assignCompanyAccess,
  escapeLikePattern,
  guardSocioSelfChange,
  normalizeCompanyIds,
  resolveRoleOverride
} from './member-guards.ts';

export { maskEmailValue, maskEmailsInMetadata };

async function handleListMembers(
  supabase: SupabaseClient,
  ctx: CallerContext,
  wsId: string,
  headers: Record<string, string>
): Promise<Response> {
  const isPrivilegedViewer =
    ctx.isSuper || ctx.isSupport || (await isWorkspaceSocio(supabase, wsId, ctx));
  const { data: members, error } = await supabase
    .from('workspace_members')
    .select('*')
    .eq('workspace_id', wsId)
    .order('created_at', { ascending: true });
  if (error) return jsonResponse({ ok: false, error: error.message }, 500, headers);
  const rows = (members || []) as Record<string, unknown>[];
  const visibleMembers = isPrivilegedViewer
    ? rows
    : rows.filter(
        (m) =>
          String(m.status || '').toUpperCase() === 'ACTIVO' &&
          (Boolean(m.user_id && String(m.user_id) === ctx.userId) ||
            (!m.user_id && ctx.email !== '' && String(m.email || '').trim().toLowerCase() === ctx.email))
      );
  if (!isPrivilegedViewer && visibleMembers.length === 0) {
    return jsonResponse({ ok: false, error: 'No perteneces a este despacho' }, 403, headers);
  }
  const ids = visibleMembers.map((m) => String(m.id));
  const { data: accessRows } = ids.length
    ? await supabase.from('company_member_access').select('*').in('member_id', ids)
    : { data: [] };
  const byMember = new Map<string, Record<string, unknown>[]>();
  for (const a of (accessRows || []) as Record<string, unknown>[]) {
    const list = byMember.get(String(a.member_id)) || [];
    list.push(a);
    byMember.set(String(a.member_id), list);
  }
  return jsonResponse(
    { ok: true, members: visibleMembers.map((m) => mapMember(m, byMember.get(String(m.id)) || [])) },
    200,
    headers
  );
}

async function handleInviteMember(
  supabase: SupabaseClient,
  ctx: CallerContext,
  wsId: string,
  body: WorkspaceInvitesReqBody,
  nowIso: string,
  headers: Record<string, string>
): Promise<Response> {
  const email = String(body.email || '').trim().toLowerCase();
  const role = String(body.role || '').trim().toUpperCase() as DespachoRole;
  if (!email.includes('@') || !VALID_ROLES.has(role)) {
    return jsonResponse({ ok: false, error: 'Correo válido y rol válido son requeridos' }, 400, headers);
  }
  const cids = normalizeCompanyIds(body.companyIds);
  if (role === 'CLIENTE_LECTURA' && cids.length === 0) {
    return jsonResponse(
      { ok: false, error: 'Debes asignar al menos una empresa explícita al invitar a un usuario CLIENTE_LECTURA' },
      400,
      headers
    );
  }
  const companyAuthErr = await assertCompaniesBelongToWorkspace(supabase, wsId, cids, ctx);
  if (companyAuthErr) return jsonResponse({ ok: false, error: companyAuthErr }, 403, headers);

  const { data: existingRows } = await supabase
    .from('workspace_members')
    .select('*')
    .eq('workspace_id', wsId)
    .ilike('email', escapeLikePattern(email))
    .order('created_at', { ascending: true });
  const existingList = (existingRows || []) as Record<string, unknown>[];
  const existing = existingList.find((r) => String(r.status) !== 'REVOCADO') || existingList[0] || null;

  const accessScope = cids.length > 0 || role === 'CLIENTE_LECTURA' ? 'RESTRICTED' : 'ALL_COMPANIES';
  let memberRow: Record<string, unknown>;
  if (existing) {
    if (existing.status !== 'REVOCADO') {
      return jsonResponse({ ok: false, error: 'Este correo ya está registrado o invitado en el despacho' }, 409, headers);
    }
    const { data: upd, error: uErr } = await supabase
      .from('workspace_members')
      .update({ email, role, access_scope: accessScope, status: 'INVITADO', invited_by: ctx.email, updated_at: nowIso })
      .eq('id', existing.id)
      .select()
      .single();
    if (uErr) return jsonResponse({ ok: false, error: uErr.message }, 500, headers);
    memberRow = upd as Record<string, unknown>;
  } else {
    const { data: ins, error: iErr } = await supabase
      .from('workspace_members')
      .insert({
        id: `mem_${crypto.randomUUID().slice(0, 12)}`,
        workspace_id: wsId, user_id: null, email, role, access_scope: accessScope,
        status: 'INVITADO', invited_by: ctx.email || 'socio', created_at: nowIso, updated_at: nowIso
      })
      .select()
      .single();
    if (iErr) return jsonResponse({ ok: false, error: iErr.message }, 500, headers);
    memberRow = ins as Record<string, unknown>;
  }
  if (existing || cids.length > 0) {
    const assigned = await assignCompanyAccess(supabase, {
      workspaceId: wsId,
      member: memberRow as { id: unknown; user_id?: unknown },
      companyIds: cids,
      roleOverride: null,
      nowIso
    });
    if (!assigned.ok) return jsonResponse({ ok: false, error: assigned.error }, assigned.status, headers);
  }
  const { data: access } = await supabase.from('company_member_access').select('*').eq('member_id', memberRow.id);
  return jsonResponse({ ok: true, member: mapMember(memberRow, (access || []) as Record<string, unknown>[]) }, 200, headers);
}

async function handleUpdateMemberRole(
  supabase: SupabaseClient,
  ctx: CallerContext,
  wsId: string,
  body: WorkspaceInvitesReqBody,
  nowIso: string,
  headers: Record<string, string>
): Promise<Response> {
  const mid = String(body.memberId || '').trim();
  const role = String(body.role || '').trim().toUpperCase() as DespachoRole;
  if (!mid || !VALID_ROLES.has(role)) return jsonResponse({ ok: false, error: 'memberId y role válidos requeridos' }, 400, headers);

  const { data: existingMember } = await supabase
    .from('workspace_members').select('*').eq('id', mid).eq('workspace_id', wsId).maybeSingle();
  if (!existingMember) return jsonResponse({ ok: false, error: 'Miembro no encontrado' }, 404, headers);

  const { data: accessRows } = await supabase.from('company_member_access').select('*').eq('member_id', mid);
  const assignedList = (accessRows || []) as Record<string, unknown>[];
  if (role === 'CLIENTE_LECTURA' && assignedList.length === 0) {
    return jsonResponse(
      { ok: false, error: 'Debes asignar al menos una empresa antes de cambiar el rol a CLIENTE_LECTURA' },
      400,
      headers
    );
  }
  const demoteErr = role !== 'SOCIO' ? guardSocioSelfChange(existingMember, ctx, 'DEMOTE') : null;
  if (demoteErr) return jsonResponse({ ok: false, error: demoteErr }, 403, headers);
  if (role === 'CLIENTE_LECTURA') {
    await supabase.from('company_member_access').update({ role_override: null }).eq('member_id', mid);
    assignedList.forEach((a) => { a.role_override = null; });
  }

  const accessScope = assignedList.length > 0 || role === 'CLIENTE_LECTURA' ? 'RESTRICTED' : 'ALL_COMPANIES';
  const { data, error } = await supabase
    .from('workspace_members')
    .update({ role, access_scope: accessScope, updated_at: nowIso })
    .eq('id', mid).eq('workspace_id', wsId).select().single();
  if (error || !data) return jsonResponse({ ok: false, error: error?.message || 'Miembro no encontrado' }, 404, headers);
  return jsonResponse({ ok: true, member: mapMember(data, assignedList) }, 200, headers);
}

async function handleRevokeMember(
  supabase: SupabaseClient,
  ctx: CallerContext,
  wsId: string,
  body: WorkspaceInvitesReqBody,
  nowIso: string,
  headers: Record<string, string>
): Promise<Response> {
  const mid = String(body.memberId || '').trim();
  if (!mid) return jsonResponse({ ok: false, error: 'memberId requerido' }, 400, headers);
  const { data: target } = await supabase
    .from('workspace_members').select('*').eq('id', mid).eq('workspace_id', wsId).maybeSingle();
  if (!target) return jsonResponse({ ok: false, error: 'Miembro no encontrado' }, 404, headers);
  const revokeErr = guardSocioSelfChange(target, ctx, 'REVOKE');
  if (revokeErr) return jsonResponse({ ok: false, error: revokeErr }, 403, headers);
  const { data, error } = await supabase
    .from('workspace_members').update({ status: 'REVOCADO', updated_at: nowIso })
    .eq('id', mid).eq('workspace_id', wsId).select().single();
  if (error || !data) return jsonResponse({ ok: false, error: error?.message || 'Miembro no encontrado' }, 404, headers);
  return jsonResponse({ ok: true, member: mapMember(data) }, 200, headers);
}

async function handleAssignCompanyAccess(
  supabase: SupabaseClient,
  ctx: CallerContext,
  wsId: string,
  body: WorkspaceInvitesReqBody,
  nowIso: string,
  headers: Record<string, string>
): Promise<Response> {
  const mid = String(body.memberId || '').trim();
  if (!mid) return jsonResponse({ ok: false, error: 'memberId requerido' }, 400, headers);
  const { data: member } = await supabase
    .from('workspace_members').select('*').eq('id', mid).eq('workspace_id', wsId).maybeSingle();
  if (!member) return jsonResponse({ ok: false, error: 'Miembro no encontrado en el despacho' }, 404, headers);
  const cids = normalizeCompanyIds(body.companyIds);
  if (String(member.role || '').toUpperCase() === 'CLIENTE_LECTURA' && cids.length === 0) {
    return jsonResponse(
      { ok: false, error: 'Un usuario CLIENTE_LECTURA requiere al menos una empresa asignada' },
      400,
      headers
    );
  }
  const restrictErr = cids.length > 0 ? guardSocioSelfChange(member, ctx, 'RESTRICT') : null;
  if (restrictErr) return jsonResponse({ ok: false, error: restrictErr }, 403, headers);
  const companyAuthErr = await assertCompaniesBelongToWorkspace(supabase, wsId, cids, ctx);
  if (companyAuthErr) return jsonResponse({ ok: false, error: companyAuthErr }, 403, headers);

  const roleOverride = resolveRoleOverride(member.role, body.roleOverride);
  const accessScope =
    cids.length > 0 || String(member.role || '').toUpperCase() === 'CLIENTE_LECTURA' ? 'RESTRICTED' : 'ALL_COMPANIES';
  const assigned = await assignCompanyAccess(supabase, {
    workspaceId: wsId, member, companyIds: cids, roleOverride, nowIso
  });
  if (!assigned.ok) return jsonResponse({ ok: false, error: assigned.error }, assigned.status, headers);
  await supabase.from('workspace_members').update({ access_scope: accessScope, updated_at: nowIso })
    .eq('id', mid).eq('workspace_id', wsId);
  const { data: access } = await supabase.from('company_member_access').select('*').eq('member_id', mid);
  return jsonResponse({ ok: true, companyAccess: (access || []).map(mapAccess) }, 200, headers);
}

export async function dispatchWorkspaceInvitesAction(params: {
  supabase: SupabaseClient;
  ctx: CallerContext;
  action: string;
  body: WorkspaceInvitesReqBody;
  emailConfirmedAt: string | undefined;
  headers: Record<string, string>;
}): Promise<Response> {
  const { supabase, ctx, action, body, emailConfirmedAt, headers } = params;
  const wsId = String(body.workspaceId || '').trim();
  const nowIso = new Date().toISOString();

  if (action === 'ACCEPT_PENDING_INVITES') return handleAcceptPendingInvites(supabase, ctx, emailConfirmedAt, nowIso, headers);
  if (action === 'GET_COMPANY_ROLE') {
    const cid = String(body.companyId || '').trim();
    if (!cid) return jsonResponse({ ok: false, error: 'companyId requerido' }, 400, headers);
    return jsonResponse({ ok: true, companyId: cid, ...(await resolveCompanyRole(supabase, cid, ctx)) }, 200, headers);
  }
  if (action === 'LIST_COMPANY_AUDIT') return handleListCompanyAudit(supabase, ctx, body, headers);
  if (action === 'RECORD_COMPANY_AUDIT') return handleRecordCompanyAudit(supabase, ctx, body, nowIso, headers);
  if (!wsId) return jsonResponse({ ok: false, error: 'workspaceId requerido' }, 400, headers);
  if (action === 'LIST_MEMBERS') return handleListMembers(supabase, ctx, wsId, headers);
  if (!(await isWorkspaceSocio(supabase, wsId, ctx))) {
    return jsonResponse({ ok: false, error: 'Solo el SOCIO o dueño del despacho puede gestionar miembros' }, 403, headers);
  }
  if (action === 'INVITE_MEMBER') return handleInviteMember(supabase, ctx, wsId, body, nowIso, headers);
  if (action === 'UPDATE_MEMBER_ROLE') return handleUpdateMemberRole(supabase, ctx, wsId, body, nowIso, headers);
  if (action === 'REVOKE_MEMBER') return handleRevokeMember(supabase, ctx, wsId, body, nowIso, headers);
  if (action === 'ASSIGN_COMPANY_ACCESS') return handleAssignCompanyAccess(supabase, ctx, wsId, body, nowIso, headers);
  return jsonResponse({ ok: false, error: `Acción '${action}' no soportada` }, 400, headers);
}
