import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { isSuperAdminEmail, jsonResponse, resolvePlatformRole } from '../_shared/admin-edge-auth.ts';
import {
  type AdminActorContext,
  type AdminOpsAction,
  type AdminOpsRequestBody,
  VALID_ROLES
} from './mappers.ts';
import {
  handleClearBroadcast,
  handlePublishBroadcast,
  handleRecordAudit,
  handleResolvePlatformAlert,
  handleUpsertWorkspaceQuota,
  writeAudit
} from './platform-handlers.ts';

async function handleSetUserStatus(
  supabase: SupabaseClient,
  ctx: AdminActorContext,
  body: AdminOpsRequestBody,
  headers: Record<string, string>
): Promise<Response> {
  const targetUserId = (body.userId || '').trim();
  const nextStatus = body.status;
  if (!targetUserId || (nextStatus !== 'ACTIVO' && nextStatus !== 'SUSPENDIDO')) {
    return jsonResponse({ ok: false, error: 'userId y status (ACTIVO | SUSPENDIDO) son requeridos' }, 400, headers);
  }
  if (targetUserId === ctx.userId) {
    return jsonResponse({ ok: false, error: 'No puedes cambiar el estado de tu propia cuenta administrativa' }, 400, headers);
  }

  const { data: targetProfile, error: targetLookupErr } = await supabase
    .from('user_profiles')
    .select('id, email, platform_role, is_superadmin')
    .eq('id', targetUserId)
    .maybeSingle();

  if (targetLookupErr) return jsonResponse({ ok: false, error: targetLookupErr.message }, 500, headers);
  if (!targetProfile) return jsonResponse({ ok: false, error: 'Usuario no encontrado' }, 404, headers);

  const targetRole = resolvePlatformRole(targetProfile.platform_role, targetProfile.is_superadmin, targetProfile.email);
  if (targetRole === 'SUPERADMIN') {
    return jsonResponse({ ok: false, error: 'No es posible suspender una cuenta SuperAdmin' }, 403, headers);
  }

  const { error: updErr } = await supabase.from('user_profiles').update({ status: nextStatus }).eq('id', targetUserId);
  if (updErr) return jsonResponse({ ok: false, error: updErr.message }, 500, headers);

  await writeAudit(supabase, ctx, {
    auditAction: 'SET_USER_STATUS',
    targetType: 'user',
    targetId: targetUserId,
    metadata: { status: nextStatus, reason: body.reason ?? null }
  });
  return jsonResponse({ ok: true, userId: targetUserId, status: nextStatus }, 200, headers);
}

async function handleSetUserRole(
  supabase: SupabaseClient,
  ctx: AdminActorContext,
  body: AdminOpsRequestBody,
  headers: Record<string, string>
): Promise<Response> {
  const targetUserId = (body.userId || '').trim();
  const nextRole = body.platformRole;
  if (!targetUserId || !nextRole || !VALID_ROLES.has(nextRole)) {
    return jsonResponse(
      { ok: false, error: 'userId y platformRole (SUPERADMIN|SUPPORT_READONLY|BILLING_OPS|NONE) son requeridos' },
      400,
      headers
    );
  }
  if (targetUserId === ctx.userId && nextRole !== 'SUPERADMIN') {
    return jsonResponse({ ok: false, error: 'No puedes revocar tu propio rol SUPERADMIN' }, 400, headers);
  }

  const { data: targetProfile, error: targetLookupErr } = await supabase
    .from('user_profiles')
    .select('id, email')
    .eq('id', targetUserId)
    .maybeSingle();

  if (targetLookupErr) return jsonResponse({ ok: false, error: targetLookupErr.message }, 500, headers);
  if (!targetProfile) return jsonResponse({ ok: false, error: 'Usuario no encontrado' }, 404, headers);
  if (isSuperAdminEmail(String(targetProfile.email || '')) && nextRole !== 'SUPERADMIN') {
    return jsonResponse({ ok: false, error: 'No es posible revocar el rol SUPERADMIN de la cuenta raíz' }, 403, headers);
  }

  const { error: roleErr } = await supabase
    .from('user_profiles')
    .update({ platform_role: nextRole, is_superadmin: nextRole === 'SUPERADMIN' })
    .eq('id', targetUserId);
  if (roleErr) return jsonResponse({ ok: false, error: roleErr.message }, 500, headers);

  await writeAudit(supabase, ctx, {
    auditAction: 'SET_USER_ROLE',
    targetType: 'user',
    targetId: targetUserId,
    metadata: { platformRole: nextRole }
  });
  return jsonResponse({ ok: true, userId: targetUserId, platformRole: nextRole }, 200, headers);
}

async function handleDeleteCompany(
  supabase: SupabaseClient,
  ctx: AdminActorContext,
  body: AdminOpsRequestBody,
  headers: Record<string, string>
): Promise<Response> {
  const companyId = (body.companyId || '').trim();
  if (!companyId) return jsonResponse({ ok: false, error: 'companyId es requerido' }, 400, headers);

  const { data: comp, error: compErr } = await supabase
    .from('companies')
    .select('id, name, rfc')
    .eq('id', companyId)
    .maybeSingle();

  if (compErr) return jsonResponse({ ok: false, error: compErr.message }, 500, headers);
  if (!comp) return jsonResponse({ ok: false, error: 'Empresa no encontrada' }, 404, headers);

  const { data: deleted, error: rpcErr } = await supabase.rpc('delete_company_cascade', { company_id_param: companyId });
  if (rpcErr) return jsonResponse({ ok: false, error: rpcErr.message }, 500, headers);

  await writeAudit(supabase, ctx, {
    auditAction: 'DELETE_COMPANY',
    targetType: 'company',
    targetId: companyId,
    metadata: { companyName: comp.name ?? null, companyRfc: comp.rfc ?? null }
  });
  return jsonResponse({ ok: true, deleted: Boolean(deleted ?? true), companyId }, 200, headers);
}

/** Despacha una acción administrativa validada al manejador correspondiente. */
export async function dispatchAdminOpsAction(
  action: AdminOpsAction,
  supabase: SupabaseClient,
  ctx: AdminActorContext,
  body: AdminOpsRequestBody,
  headers: Record<string, string>
): Promise<Response> {
  switch (action) {
    case 'SET_USER_STATUS': return handleSetUserStatus(supabase, ctx, body, headers);
    case 'SET_USER_ROLE': return handleSetUserRole(supabase, ctx, body, headers);
    case 'DELETE_COMPANY': return handleDeleteCompany(supabase, ctx, body, headers);
    case 'PUBLISH_BROADCAST': return handlePublishBroadcast(supabase, ctx, body, headers);
    case 'CLEAR_BROADCAST': return handleClearBroadcast(supabase, ctx, headers);
    case 'UPSERT_WORKSPACE_QUOTA': return handleUpsertWorkspaceQuota(supabase, ctx, body, headers);
    case 'RESOLVE_PLATFORM_ALERT': return handleResolvePlatformAlert(supabase, ctx, body, headers);
    case 'RECORD_AUDIT': return handleRecordAudit(supabase, ctx, body, headers);
    default: return jsonResponse({ ok: false, error: `Acción '${action}' no reconocida` }, 400, headers);
  }
}
