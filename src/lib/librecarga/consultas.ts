import { getRequiredSupabase } from '../supabase';
import { fetchAllRows } from '../supabase/supabase-pagination';
import { getTodayLocalIso } from '../../shared/date-utils';
import { fail } from './cuentas';
import type { Proposal } from './types';

export const FIELDS =
  'id,company_id,kind,source,version,data,status,reason,poliza_id,previous_poliza_id,created_at,updated_at' as const;
export const pageSize = 25;
export async function inbox(company: string, page: number, status: Proposal['status'] | 'all') {
  let query = getRequiredSupabase().from('lc_proposals').select(FIELDS, { count: 'exact' }).eq(
    'company_id',
    company,
  );
  if (status !== 'all') query = query.eq('status', status);
  const { data, error, count } = await query.order('created_at', { ascending: false }).order('id', {
    ascending: false,
  }).range(page * pageSize, (page + 1) * pageSize - 1);
  // PostgREST devuelve 416 si un revisor vació la última página durante la consulta.
  if (page > 0 && error?.code === 'PGRST103') return { rows: [], count: 0 };
  if (error) throw Error(error.message);
  return { rows: data ?? [], count: count ?? 0 };
}
export async function companyLink(company: string) {
  const { data, error } = await getRequiredSupabase().from('lc_links').select(
    'company_id,org_id,rfc,cutoff,active,linked_at,revoked_at',
  ).eq('company_id', company).maybeSingle();
  if (error) throw Error(error.message);
  return data;
}
export async function issueCode(company: string) {
  const { data, error } = await getRequiredSupabase().rpc('lc_issue_code', { p_company: company });
  if (error || !data) throw Error(error?.message || 'No se pudo generar el código.');
  return data;
}
export async function revoke(company: string) {
  const { error } = await getRequiredSupabase().rpc('lc_revoke', { p_company: company });
  if (error) throw Error(error.message);
}
export async function journalHeader(company: string, id: string, db = getRequiredSupabase()) {
  const { data: pol, error } = await db.from('polizas').select('id,folio,tipo,fecha,ejercicio,periodo').eq(
    'company_id',
    company,
  ).eq('id', id).single();
  if (error || !pol) fail(error?.message || 'Póliza original no disponible.');
  // Misma regla que lc_posting_day. Date trunca los microsegundos de PostgreSQL.
  const stamp = new Date(pol.fecha);
  const civil = stamp.getTime() % 86_400_000 === 0 && !/\.\d*[1-9]/.test(pol.fecha)
    && stamp.getUTCFullYear() === pol.ejercicio && stamp.getUTCMonth() + 1 === pol.periodo;
  return { ...pol, fecha: civil ? stamp.toISOString().slice(0, 10) : getTodayLocalIso(stamp) };
}
export async function previousJournal(company: string, id: string) {
  const db = getRequiredSupabase();
  const pol = await journalHeader(company, id, db);
  const rows = await fetchAllRows((from, to) =>
    db.from('poliza_movements').select('account_code,account_name,cargo,abono,referencia').eq(
      'poliza_id',
      pol.id,
    ).order('id').range(from, to)
  );
  return { pol, rows };
}
export async function repCandidates(company: string, invoice: string, db = getRequiredSupabase()) {
  if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(invoice)) return [];
  const variants = [...new Set([invoice, invoice.toLowerCase(), invoice.toUpperCase()])];
  const clauses = [
    'uuid_relacionado.ilike.' + invoice,
    ...variants.map((id) => 'related_docs.cs.' + JSON.stringify([{ idDocumento: id }])),
  ];
  const docs = await fetchAllRows((from, to) =>
    db.from('cfdi_documents')
      .select('uuid,fecha,total,moneda,uuid_relacionado,related_docs').eq('company_id', company).eq(
        'direction',
        'RECIBIDO',
      )
      .eq('tipo_comprobante', 'P').eq('status_sat', 'VIGENTE').is('poliza_id', null).or(clauses.join(',')).order('fecha', {
        ascending: false,
      }).order('id').range(from, to)
  );
  const upper = invoice.toUpperCase();
  return docs.filter((d) =>
    String(d.uuid_relacionado).toUpperCase() === upper || Array.isArray(d.related_docs) &&
      d.related_docs.some((r) => String(r?.idDocumento).toUpperCase() === upper)
  ).map((d) => ({
    uuid: String(d.uuid),
    date: String(d.fecha).slice(0, 10),
    amount: Number(d.total),
    currency: String(d.moneda),
  }));
}
export async function profit(company: string, page: number) {
  const { data, error, count } = await getRequiredSupabase().from('lc_profit').select(
    'shipment_id,reference,mode,ejercicio,periodo,business_segment_id,revenue,costs,profit',
    { count: 'exact' },
  ).eq('company_id', company)
    .order('ejercicio', { ascending: false }).order('periodo', { ascending: false }).order('shipment_id')
    .order('business_segment_id').range(page * pageSize, (page + 1) * pageSize - 1);
  if (error) throw Error(error.message);
  const ids = [...new Set((data ?? []).map(row => row.business_segment_id).filter(Boolean))];
  const labels = new Map<string, string>();
  if (ids.length) {
    const segments = await getRequiredSupabase().from('business_segments').select('id,code,name')
      .eq('company_id', company).in('id', ids);
    if (segments.error) throw Error(segments.error.message);
    for (const s of segments.data ?? []) labels.set(s.id, [s.code, s.name].filter(Boolean).join(' · '));
  }
  return {
    rows: (data ?? []).map(row => ({
      ...row,
      segment: row.business_segment_id ? labels.get(row.business_segment_id) || 'Segmento no disponible' : 'Sin asignar',
    })),
    count: count ?? 0,
  };
}
