/**
 * Guardas puras/atómicas de workspace-invites (Ronda 16, P1-03 / P1-22):
 * búsqueda de correo case-insensitive, anti auto-revocación del SOCIO y asignación
 * de empresas vía RPC `assign_company_access_atomic` con respaldo seguro.
 */
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { VALID_ROLES, type CallerContext, type DespachoRole } from './helpers.ts';

/** Acciones que mutan estado y que `SUPPORT_READONLY` jamás puede ejecutar. */
export const MUTATING_ACTIONS = new Set([
  'ACCEPT_PENDING_INVITES',
  'RECORD_COMPANY_AUDIT',
  'INVITE_MEMBER',
  'UPDATE_MEMBER_ROLE',
  'REVOKE_MEMBER',
  'ASSIGN_COMPANY_ACCESS'
]);

/** Soporte de plataforma (solo lectura) que no es SuperAdmin: no puede mutar nada. */
export function isReadOnlySupport(ctx: Pick<CallerContext, 'isSupport' | 'isSuper'>): boolean {
  return ctx.isSupport && !ctx.isSuper;
}

/** Escapa `%`, `_` y `\` para usar un valor literal dentro de `.ilike()`. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

type MemberLike = { user_id?: unknown; email?: unknown; role?: unknown };

/** Indica si el miembro objetivo es el propio usuario que llama. */
export function isSelfMember(member: MemberLike, ctx: Pick<CallerContext, 'userId' | 'email'>): boolean {
  if (member.user_id && String(member.user_id) === ctx.userId) return true;
  return !member.user_id && ctx.email !== '' && String(member.email || '').trim().toLowerCase() === ctx.email;
}

export type SocioChange = 'DEMOTE' | 'REVOKE' | 'RESTRICT';

/** Impide que un SOCIO se revoque, degrade o restrinja a sí mismo (quedaría sin gestión del despacho). */
export function guardSocioSelfChange(
  member: MemberLike,
  ctx: Pick<CallerContext, 'userId' | 'email'>,
  change: SocioChange
): string | null {
  if (String(member.role || '').toUpperCase() !== 'SOCIO' || !isSelfMember(member, ctx)) return null;
  if (change === 'REVOKE') return 'Un SOCIO no puede revocar su propio acceso al despacho';
  if (change === 'DEMOTE') return 'Un SOCIO no puede degradar su propio rol';
  return 'Un SOCIO no puede restringir su propio acceso a empresas específicas';
}

/** Normaliza una lista de ids de empresa (únicos, sin vacíos). */
export function normalizeCompanyIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const ids = raw.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).map((c) => c.trim());
  return Array.from(new Set(ids));
}

/** `roleOverride` efectivo: siempre null para CLIENTE_LECTURA y solo roles válidos para el resto. */
export function resolveRoleOverride(memberRole: unknown, requested: unknown): DespachoRole | null {
  if (String(memberRole || '').toUpperCase() === 'CLIENTE_LECTURA') return null;
  const up = typeof requested === 'string' ? requested.trim().toUpperCase() : '';
  return VALID_ROLES.has(up as DespachoRole) ? (up as DespachoRole) : null;
}

export type AssignResult = { ok: true } | { ok: false; status: number; error: string };

function isMissingRpc(error: { code?: string; message?: string }): boolean {
  const msg = String(error.message || '');
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    /could not find the function|function .* does not exist/i.test(msg)
  );
}

function mapRpcError(message: string): { status: number; error: string } {
  if (/^FORBIDDEN/.test(message)) return { status: 403, error: message };
  if (/^MEMBER_NOT_FOUND/.test(message)) return { status: 404, error: message };
  if (/^COMPANY_WORKSPACE_MISMATCH/.test(message)) return { status: 403, error: message };
  if (/^(INVALID_ARGUMENTS|INVALID_ROLE_OVERRIDE)/.test(message)) return { status: 400, error: message };
  return { status: 500, error: message };
}

/**
 * Reemplaza el acceso por empresa de un miembro. Usa la RPC atómica `assign_company_access_atomic`;
 * si aún no existe en la base, cae al flujo anterior (delete + insert) sin perder compatibilidad.
 */
export async function assignCompanyAccess(
  supabase: SupabaseClient,
  input: {
    workspaceId: string;
    member: { id: unknown; user_id?: unknown };
    companyIds: string[];
    roleOverride: DespachoRole | null;
    nowIso: string;
  }
): Promise<AssignResult> {
  const memberId = String(input.member.id);
  const { error: rpcErr } = await supabase.rpc('assign_company_access_atomic', {
    p_workspace_id: input.workspaceId,
    p_member_id: memberId,
    p_company_ids: input.companyIds,
    p_role_override: input.roleOverride
  });
  if (!rpcErr) return { ok: true };
  if (!isMissingRpc(rpcErr)) return { ok: false, ...mapRpcError(String(rpcErr.message || 'Error interno')) };

  const { error: delErr } = await supabase.from('company_member_access').delete().eq('member_id', memberId);
  if (delErr) return { ok: false, status: 500, error: delErr.message };
  if (input.companyIds.length === 0) return { ok: true };
  const { error: insErr } = await supabase.from('company_member_access').insert(
    input.companyIds.map((cid) => ({
      id: `cma_${crypto.randomUUID().slice(0, 12)}`,
      company_id: cid,
      member_id: memberId,
      user_id: input.member.user_id ?? null,
      role_override: input.roleOverride,
      created_at: input.nowIso
    }))
  );
  return insErr ? { ok: false, status: 500, error: insErr.message } : { ok: true };
}
