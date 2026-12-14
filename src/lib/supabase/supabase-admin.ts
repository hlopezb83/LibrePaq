import { supabase } from '../supabase';
import type { AdminPlatformMetrics, AdminCompanySummary } from '../../shared/admin-types';
import { isDemoCompanyRecord, isSatErrorCode } from '../../shared/admin-constants';
import { adminApi } from '../api/admin.api';
import { hasPlatformAdminAccess, isSuperAdminEmail, normalizePlatformRole } from '../superadmin-env';
import { fetchAllRows } from './supabase-pagination';
import { type Row, inferName, getAdminUsers } from './supabase-admin-profiles';
import { fetchCompanyCountsBatched } from './supabase-admin-counts';

export const supabaseAdminApi = {
  async getAdminCompanies(): Promise<AdminCompanySummary[]> {
    const client = supabase;
    if (!client) return [];
    let compRows: Row[];
    try {
      compRows = await fetchAllRows<Row>((from, to) =>
        client.from('companies').select('*').order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to)
      );
    } catch (err) {
      console.warn('Error al consultar empresas en Supabase Cloud:', err instanceof Error ? err.message : String(err));
      return [];
    }

    const [profRows, authRes] = await Promise.all([
      fetchAllRows<Row>((from, to) =>
        client.from('user_profiles').select('*').order('id', { ascending: true }).range(from, to)
      ).catch(() => [] as Row[]),
      client.auth.getUser()
    ]);

    const profilesById = new Map<string, Row>();
    for (const p of profRows) if (p.id) profilesById.set(String(p.id), p);
    const currentUser = authRes.data?.user;
    const callerProfile = currentUser?.id ? profilesById.get(currentUser.id) : undefined;
    const callerRole = normalizePlatformRole(
      callerProfile?.platform_role ? String(callerProfile.platform_role) : null,
      Boolean(callerProfile?.is_superadmin), currentUser?.email
    );
    const hasAdminAccess = hasPlatformAdminAccess(callerRole);

    let polMap = new Map<string, number>(), cfdiMap = new Map<string, number>();
    const fielMap = new Map<string, string | null>();
    if (hasAdminAccess && compRows.length > 0) {
      const companyIds = compRows.map((c) => String(c.id));
      const [counts, fielRows] = await Promise.all([
        fetchCompanyCountsBatched(companyIds),
        fetchAllRows<Row>((from, to) =>
          client.from('fiel_credentials').select('company_id, valid_to').order('company_id', { ascending: true }).range(from, to)
        ).catch(() => [] as Row[])
      ]);
      polMap = counts.polMap;
      cfdiMap = counts.cfdiMap;
      for (const f of fielRows) if (f.company_id) fielMap.set(String(f.company_id), f.valid_to ? String(f.valid_to) : null);
    }

    return compRows.map((c: Row) => {
      const id = String(c.id), rawUserId = c.user_id ? String(c.user_id) : undefined, name = String(c.name || '');
      const isDemo = isDemoCompanyRecord({ rfc: c.rfc, name, user_id: rawUserId });
      const base: AdminCompanySummary = {
        id, name, rfc: String(c.rfc), regimenFiscal: String(c.regimen_fiscal || '601 - General de Ley Personas Morales'),
        codigoPostal: String(c.codigo_postal || '64000'), currentYear: Number(c.current_year || 2026),
        currentPeriod: Number(c.current_period || 10), ownerType: isDemo ? 'demo' : 'user',
        createdAt: String(c.created_at || new Date().toISOString()),
        ...(hasAdminAccess ? { polizasCount: polMap.get(id) ?? 0, cfdisCount: cfdiMap.get(id) ?? 0, hasFiel: fielMap.has(id), fielValidTo: fielMap.get(id) ?? null } : {})
      };
      if (isDemo) return base;

      const profile = rawUserId ? profilesById.get(rawUserId) : undefined;
      if (profile) {
        const email = String(profile.email || '');
        const isSuper = normalizePlatformRole(profile.platform_role ? String(profile.platform_role) : null, Boolean(profile.is_superadmin), email) === 'SUPERADMIN';
        return {
          ...base, userId: rawUserId, userEmail: email || undefined,
          userFullName: String(profile.full_name || email.split('@')[0] || 'Usuario Registrado'),
          userProvider: (profile.provider as 'google' | 'email') || 'email',
          userWorkspaceId: profile.workspace_id ? String(profile.workspace_id) : null,
          userIsSuperAdmin: isSuper, ownerType: isSuper ? 'superadmin' : 'user'
        };
      }
      if (currentUser && currentUser.id === rawUserId) {
        const email = currentUser.email || 'hlopezb@gmail.com', isSuper = isSuperAdminEmail(email);
        return {
          ...base, userId: rawUserId, userEmail: email,
          userFullName: String(currentUser.user_metadata?.full_name || 'Hector Lopez'),
          userProvider: (currentUser.app_metadata?.provider as 'google' | 'email') || 'email',
          userIsSuperAdmin: isSuper, ownerType: isSuper ? 'superadmin' : 'user'
        };
      }
      return { ...base, userId: rawUserId, userFullName: inferName(name) || 'Usuario Registrado' };
    });
  },

  getAdminUsers,

  async getAdminMetrics(): Promise<AdminPlatformMetrics> {
    const flags = { supabaseConnected: Boolean(supabase), googleAdsActive: true, satSoapOnline: true, lastSyncIso: new Date().toISOString() };
    if (!supabase) {
      return { totalUsers: 1, newUsers7d: 0, newUsers30d: 0, totalCompanies: 0, activeCompaniesCount: 0, companiesWithFielCount: 0, totalPolizas: 0, totalCfdis: 0, satErrors7d: 0, ...flags };
    }

    const { data: rpcData, error: rpcErr } = await supabase.rpc('admin_get_platform_summary');
    if (!rpcErr && rpcData && typeof rpcData === 'object') {
      const s = rpcData as Row;
      return {
        totalUsers: Number(s.totalUsers ?? 1), newUsers7d: Number(s.newUsers7d ?? 0), newUsers30d: Number(s.newUsers30d ?? 0),
        totalCompanies: Number(s.totalCompanies ?? 0), activeCompaniesCount: Number(s.activeCompaniesCount ?? 0),
        companiesWithFielCount: Number(s.companiesWithFielCount ?? 0), totalPolizas: Number(s.totalPolizas ?? 0),
        totalCfdis: Number(s.totalCfdis ?? 0), satErrors7d: Number(s.satErrors7d ?? 0), ...flags
      };
    }

    const client = supabase;
    const since7d = Date.now() - 7 * 86400000, since30d = Date.now() - 30 * 86400000;
    const since7dIso = new Date(since7d).toISOString();
    const [usrRows, compRows, satRows] = await Promise.all([
      fetchAllRows<Row>((from, to) =>
        client.from('user_profiles').select('id, created_at').order('id', { ascending: true }).range(from, to)
      ).catch(() => [] as Row[]),
      fetchAllRows<Row>((from, to) =>
        client.from('companies').select('id, name, rfc, user_id').order('id', { ascending: true }).range(from, to)
      ).catch(() => [] as Row[]),
      fetchAllRows<Row>((from, to) =>
        client.from('sat_download_requests').select('id, estado_solicitud, codigo_estado_sat').gte('created_at', since7dIso).order('id', { ascending: true }).range(from, to)
      ).catch(() => [] as Row[])
    ]);
    const realCompanies = compRows.filter((c) => !isDemoCompanyRecord({ rfc: c.rfc, name: c.name }));
    const realIds = realCompanies.map((c) => String(c.id));

    let totalPolizas = 0, totalCfdis = 0, activeCompaniesCount = 0, companiesWithFielCount = 0;
    if (realIds.length > 0) {
      const [{ polMap, cfdiMap }, fielRows] = await Promise.all([
        fetchCompanyCountsBatched(realIds),
        fetchAllRows<Row>((from, to) =>
          client.from('fiel_credentials').select('company_id').in('company_id', realIds).order('company_id', { ascending: true }).range(from, to)
        ).catch(() => [] as Row[])
      ]);
      for (const cid of realIds) {
        const p = polMap.get(cid) ?? 0, c = cfdiMap.get(cid) ?? 0;
        totalPolizas += p;
        totalCfdis += c;
        if (p > 0 || c > 0) activeCompaniesCount += 1;
      }
      companiesWithFielCount = new Set(fielRows.map((f) => String(f.company_id))).size;
    }

    const satErrors7d = satRows.filter((r) => isSatErrorCode(r.estado_solicitud, r.codigo_estado_sat)).length;
    const distinctUsers = new Set(realCompanies.map((c) => String(c.user_id || '')).filter((id) => id && id !== 'demo'));

    return {
      totalUsers: Math.max(1, distinctUsers.size, usrRows.length),
      newUsers7d: usrRows.filter((u) => new Date(String(u.created_at || 0)).getTime() >= since7d).length,
      newUsers30d: usrRows.filter((u) => new Date(String(u.created_at || 0)).getTime() >= since30d).length,
      totalCompanies: realCompanies.length, activeCompaniesCount, companiesWithFielCount,
      totalPolizas, totalCfdis, satErrors7d, ...flags
    };
  },

  getBroadcastMessage: adminApi.getBroadcastMessage,
  setBroadcastMessage: adminApi.setBroadcastMessage,

  async updateUserProfileWorkspace(payload: {
    userId: string; workspaceId: string; workspaceName: string; acquisitionSource?: string;
    gclid?: string | null; utmCampaign?: string | null; utmTerm?: string | null;
  }): Promise<void> {
    if (!supabase) return;
    try {
      const attrs = {
        workspace_id: payload.workspaceId, workspace_name: payload.workspaceName,
        acquisition_source: payload.acquisitionSource || 'organic_or_direct',
        gclid: payload.gclid || null, utm_campaign: payload.utmCampaign || null, utm_term: payload.utmTerm || null
      };
      await supabase.auth.updateUser({ data: { ...attrs, workspace_created_at: new Date().toISOString() } });
      await supabase.from('user_profiles').update(attrs).eq('id', payload.userId);
    } catch { /* best-effort update */ }
  }
};
