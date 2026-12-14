import { readRows } from './validated-rows';
import { supabase } from '../supabase';
import type { AdminCompanyDetail, AdminSatHealthResponse } from '../../shared/admin-types';
import { isDemoCompanyRecord, isSatErrorCode } from '../../shared/admin-constants';
import { normalizePlatformRole } from '../superadmin-env';
import { fetchAllRows } from './supabase-pagination';

export type Row = Record<string, unknown>;

export async function buildSatHealthFallback(): Promise<AdminSatHealthResponse> {
  const client = supabase;
  if (!client) throw new Error('Supabase no disponible');
  const since7dIso = new Date(Date.now() - 7 * 86400000).toISOString();
  const [reqs7d, recentRes, compRows, fielRows] = await Promise.all([
    fetchAllRows<Row>((from, to) =>
      client.from('sat_download_requests').select('*').gte('created_at', since7dIso).order('created_at', { ascending: false }).order('id', { ascending: true }).range(from, to)
    ),
    client.from('sat_download_requests').select('*').order('created_at', { ascending: false }).limit(25),
    fetchAllRows<Row>((from, to) =>
      client.from('companies').select('id, name, rfc').order('id', { ascending: true }).range(from, to)
    ).catch(() => []),
    fetchAllRows<Row>((from, to) =>
      client.from('fiel_credentials').select('company_id, rfc_titular, numero_serie, valid_to').order('company_id', { ascending: true }).range(from, to)
    ).catch(() => [])
  ]);

  const compMap = new Map<string, { name: string; rfc: string }>();
  for (const c of compRows) compMap.set(String(c.id), { name: String(c.name || ''), rfc: String(c.rfc || '') });

  let completed = 0, pending = 0, failed = 0;
  const errCounts = new Map<string, number>();
  for (const r of reqs7d) {
    const st = String(r.estado_solicitud || '').toUpperCase();
    const code = String(r.codigo_estado_sat || '').trim() || 'UNKNOWN';
    if (st === 'TERMINADA' || st === 'COMPLETADA') completed += 1;
    else if (st === 'ACEPTADA' || st === 'EN_PROCESO' || st === 'SOLICITADA') pending += 1;
    else failed += 1;
    if (isSatErrorCode(r.estado_solicitud, r.codigo_estado_sat)) errCounts.set(code, (errCounts.get(code) || 0) + 1);
  }

  const expiringFiels = fielRows
    .filter((f) => Boolean(f.valid_to))
    .map((f) => {
      const cid = String(f.company_id), validTo = String(f.valid_to);
      return {
        companyId: cid, companyName: compMap.get(cid)?.name || 'Empresa', companyRfc: compMap.get(cid)?.rfc || '',
        rfcTitular: String(f.rfc_titular || ''), numeroSerie: String(f.numero_serie || ''), validTo,
        daysRemaining: Math.ceil((new Date(validTo).getTime() - Date.now()) / 86400000)
      };
    })
    .filter((f) => Number.isFinite(f.daysRemaining) && f.daysRemaining <= 90)
    .sort((a, b) => a.daysRemaining - b.daysRemaining);

  return {
    totalRequests7d: reqs7d.length, completedRequests7d: completed, pendingRequests7d: pending, failedRequests7d: failed,
    errorCodeBreakdown: Array.from(errCounts.entries()).map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count),
    recentRequests: readRows(recentRes.data || []).map((r) => ({
      id: String(r.id), companyId: String(r.company_id),
      companyName: compMap.get(String(r.company_id))?.name || 'Empresa', companyRfc: compMap.get(String(r.company_id))?.rfc || '',
      tipoSolicitud: String(r.tipo_solicitud || ''), estadoSolicitud: String(r.estado_solicitud || ''),
      codigoEstadoSat: String(r.codigo_estado_sat || ''), mensajeSat: String(r.mensaje_sat || ''),
      cfdisDescargados: Number(r.cfdis_descargados || 0), createdAt: String(r.created_at || '')
    })),
    expiringFiels, checkedAtIso: new Date().toISOString()
  };
}

export async function buildCompanyDetailFallback(companyId: string): Promise<AdminCompanyDetail> {
  if (!supabase) throw new Error('Supabase no disponible');
  const { data: comp, error } = await supabase.from('companies').select('*').eq('id', companyId).maybeSingle();
  if (error || !comp) throw new Error(error?.message || 'Empresa no encontrada');

  const c = comp as Row;
  const uid = c.user_id ? String(c.user_id) : undefined;
  const [profRes, accRes, polRes, cfdiRes, bankRes, fielRes, lockRes, lastPolRes, lastCfdiRes] = await Promise.all([
    uid && uid !== 'demo' ? supabase.from('user_profiles').select('email, full_name, provider, is_superadmin, platform_role, workspace_id').eq('id', uid).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from('accounts').select('id', { count: 'exact', head: true }).eq('company_id', companyId),
    supabase.from('polizas').select('id', { count: 'exact', head: true }).eq('company_id', companyId),
    supabase.from('cfdi_documents').select('id', { count: 'exact', head: true }).eq('company_id', companyId),
    supabase.from('bank_statement_lines').select('id', { count: 'exact', head: true }).eq('company_id', companyId),
    supabase.from('fiel_credentials').select('company_id, valid_to, numero_serie').eq('company_id', companyId).maybeSingle(),
    supabase.from('period_locks').select('is_locked').eq('company_id', companyId).eq('ejercicio', Number(c.current_year || 2026)).eq('periodo', Number(c.current_period || 10)).maybeSingle(),
    supabase.from('polizas').select('created_at').eq('company_id', companyId).order('created_at', { ascending: false }).limit(1),
    supabase.from('cfdi_documents').select('fecha').eq('company_id', companyId).order('fecha', { ascending: false }).limit(1)
  ]);

  const prof = (profRes.data as Row | null) || null, fiel = (fielRes.data as Row | null) || null;
  const isSuper = normalizePlatformRole(
    prof?.platform_role ? String(prof.platform_role) : null, Boolean(prof?.is_superadmin), prof?.email ? String(prof.email) : undefined
  ) === 'SUPERADMIN';
  const isDemo = isDemoCompanyRecord({ rfc: c.rfc, name: c.name, user_id: uid });
  const lastPolizaAt = (lastPolRes.data?.[0] as Row | undefined)?.created_at ? String((lastPolRes.data?.[0] as Row).created_at) : null;
  const lastCfdiDate = (lastCfdiRes.data?.[0] as Row | undefined)?.fecha ? String((lastCfdiRes.data?.[0] as Row).fecha) : null;

  return {
    company: {
      id: String(c.id), name: String(c.name || ''), rfc: String(c.rfc || ''),
      regimenFiscal: String(c.regimen_fiscal || ''), codigoPostal: String(c.codigo_postal || ''),
      currentYear: Number(c.current_year || 2026), currentPeriod: Number(c.current_period || 10),
      userId: uid, userEmail: prof?.email ? String(prof.email) : undefined, userFullName: prof?.full_name ? String(prof.full_name) : undefined,
      userProvider: (prof?.provider as 'google' | 'email') || 'email',
      userWorkspaceId: prof?.workspace_id ? String(prof.workspace_id) : null, userIsSuperAdmin: isSuper,
      ownerType: isDemo ? 'demo' : isSuper ? 'superadmin' : 'user', createdAt: String(c.created_at || ''),
      polizasCount: polRes.count ?? 0, cfdisCount: cfdiRes.count ?? 0, hasFiel: Boolean(fiel),
      fielValidTo: fiel?.valid_to ? String(fiel.valid_to) : null, lastActivityAt: lastPolizaAt || lastCfdiDate
    },
    accountsCount: accRes.count ?? 0, polizasCount: polRes.count ?? 0, cfdisCount: cfdiRes.count ?? 0, bankLinesCount: bankRes.count ?? 0,
    hasFiel: Boolean(fiel), fielValidTo: fiel?.valid_to ? String(fiel.valid_to) : null, fielNumeroSerie: fiel?.numero_serie ? String(fiel.numero_serie) : null,
    isCurrentPeriodLocked: Boolean((lockRes.data as Row | null)?.is_locked), lastPolizaAt, lastCfdiDate
  };
}
