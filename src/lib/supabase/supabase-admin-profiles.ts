import { supabase } from '../supabase';
import type { AdminUserSummary } from '../../shared/admin-types';
import { normalizePlatformRole } from '../superadmin-env';
import { fetchAllRows } from './supabase-pagination';

export type Row = Record<string, unknown>;

export const inferName = (name: string): string | undefined =>
  /^Despacho Contable\s*-\s*(.+)$/i.exec(name.trim())?.[1]?.trim() || undefined;

function mapUserProfileRow(p: Row, compList: Row[]): AdminUserSummary {
  const uid = String(p.id);
  const email = String(p.email || '').toLowerCase();
  const platformRole = normalizePlatformRole(
    p.platform_role ? String(p.platform_role) : null, Boolean(p.is_superadmin), email
  );
  const isSuper = platformRole === 'SUPERADMIN';
  const meta = (p.raw_user_meta_data as Row | undefined) || {};
  const displayName = String(p.full_name || email.split('@')[0] || 'Contador');
  const gclid = p.gclid ? String(p.gclid) : meta.gclid ? String(meta.gclid) : undefined;
  const rawSrc = String(p.acquisition_source || meta.acquisition_source || '');
  const acquisitionSource: AdminUserSummary['acquisitionSource'] =
    rawSrc === 'google_ads' || gclid ? 'google_ads' : rawSrc === 'utm' ? 'utm' : rawSrc ? 'organic_or_direct' : undefined;

  return {
    id: uid, email: String(p.email || ''), fullName: displayName,
    workspaceId: isSuper ? undefined : String(p.workspace_id || meta.workspace_id || `ws_${uid.slice(0, 8)}`),
    workspaceName: isSuper ? undefined : String(p.workspace_name || meta.workspace_name || `Workspace — ${displayName}`),
    provider: (p.provider as 'google' | 'email') || 'email', acquisitionSource, gclid,
    utmCampaign: p.utm_campaign ? String(p.utm_campaign) : meta.utm_campaign ? String(meta.utm_campaign) : undefined,
    utmTerm: p.utm_term ? String(p.utm_term) : meta.utm_term ? String(meta.utm_term) : undefined,
    whatsappPhone: p.whatsapp_phone ? String(p.whatsapp_phone) : null,
    whatsappHelpRequested: Boolean(p.whatsapp_help_requested),
    whatsappOptInSatAlerts: Boolean(p.whatsapp_opt_in_sat_alerts),
    whatsappCapturedAt: p.whatsapp_captured_at ? String(p.whatsapp_captured_at) : null,
    onboardingFollowupSentAt: p.onboarding_followup_sent_at ? String(p.onboarding_followup_sent_at) : null,
    isSuperAdmin: isSuper, platformRole, createdAt: String(p.created_at || new Date().toISOString()),
    lastSignInAt: p.last_sign_in_at ? String(p.last_sign_in_at) : undefined,
    companiesCount: compList.filter((c) => String(c.user_id || '') === uid).length,
    status: (p.status as 'ACTIVO' | 'SUSPENDIDO') || 'ACTIVO'
  };
}

export async function getAdminUsers(): Promise<AdminUserSummary[]> {
  const client = supabase;
  if (!client) return [];
  const [profiles, compList] = await Promise.all([
    fetchAllRows<Row>((from, to) =>
      client.from('user_profiles').select('*').order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to)
    ).catch(() => [] as Row[]),
    fetchAllRows<Row>((from, to) =>
      client.from('companies').select('*').order('id', { ascending: true }).range(from, to)
    ).catch(() => [] as Row[])
  ]);
  if (profiles.length > 0) return profiles.map((p) => mapUserProfileRow(p, compList));

  const { data: authData } = await client.auth.getUser();
  const u = authData?.user, ownerId = u?.id || 'usr_owner_hlopez';
  const fallbackUsers: AdminUserSummary[] = [{
    id: ownerId, email: u?.email || 'hlopezb@gmail.com', fullName: u?.user_metadata?.full_name || 'Hector Lopez',
    provider: (u?.app_metadata?.provider as 'google' | 'email') || 'email', isSuperAdmin: true,
    createdAt: u?.created_at || '2026-10-23T00:11:55.952Z', lastSignInAt: u?.last_sign_in_at || new Date().toISOString(),
    companiesCount: compList.filter((c) => String(c.user_id || '') === ownerId).length, status: 'ACTIVO'
  }];

  const seen = new Set<string>([ownerId]);
  for (const c of compList) {
    const uid = c.user_id ? String(c.user_id) : '';
    if (!uid || uid === 'demo' || seen.has(uid)) continue;
    seen.add(uid);
    fallbackUsers.push({
      id: uid, email: `UID ${uid.slice(0, 8)}… (habilitar política RLS)`,
      fullName: inferName(String(c.name || '')) || 'Usuario Registrado', provider: 'google', isSuperAdmin: false,
      createdAt: String(c.created_at || new Date().toISOString()),
      companiesCount: compList.filter((r) => String(r.user_id || '') === uid).length, status: 'ACTIVO'
    });
  }
  return fallbackUsers;
}
