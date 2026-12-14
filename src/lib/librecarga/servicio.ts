import { reviewError } from './erroresRevision';
import { getRequiredSupabase } from '../supabase';
import { fetchAllRows } from '../supabase/supabase-pagination';
import { fetchCompanyAccountsForPoliza } from '../supabase/supabase-cfdi-poliza-helpers';
import { mapSupabaseThirdParty } from '../supabase/supabase-fiscal-assets-helpers';
import { supabaseAccountingRules } from '../supabase/supabase-accounting-rules';
import {
  buildParsedCfdiInsertRow,
  fetchRelatedCfdiOverrides,
  mapSupabaseCfdi,
} from '../supabase/supabase-cfdi-mappers';
import { assertSupabasePeriodOpen } from '../supabase/supabase-polizas-locks';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import { getTodayLocalIso } from '../../shared/date-utils';
import { foreignRow } from './extranjero';
import { resolveOriginalPdf } from './pdf';
import { checkCfdi69BBlock } from '../../shared/engine/auto-poliza-batch';
import type { BusinessSegment, CfdiDocument, Company } from '../../shared/types';
import { documentDirection } from './documentos';
import { buildLibreCargaProposal, isFiscal, validDate } from './propuesta';
import type { Mapping, Plan, Proposal, ReviewOptions } from './types';
import { fail } from './cuentas';

const FIELDS =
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
export async function mappingOptions(company: string, db = getRequiredSupabase()) {
  const keys = await fetchAllRows<{ key: string }>((from, to) =>
    db.from('lc_mapping_options').select('key').eq('company_id', company).order('key').range(from, to)
  );
  return keys.map((row) => row.key);
}
export async function companyLink(company: string) {
  const { data, error } = await getRequiredSupabase().from('lc_links').select(
    'company_id,org_id,rfc,cutoff,active,linked_at,revoked_at',
  ).eq('company_id', company).maybeSingle();
  if (error) throw Error(error.message);
  return data;
}
export async function catalog(company: string, db = getRequiredSupabase()) {
  const [accounts, mappings, sg, tp] = await Promise.all([
    fetchCompanyAccountsForPoliza(company, db),
    fetchAllRows<Mapping>((from, to) =>
      db.from('lc_mappings').select('company_id,key,account_id,segment_id').eq('company_id', company).order(
        'key',
      ).range(from, to)
    ),
    fetchAllRows((from, to) =>
      db.from('business_segments').select('id,code,name,is_active').eq('company_id', company).order('id')
        .range(from, to)
    ),
    fetchAllRows((from, to) =>
      db.from('third_parties').select('*').eq('company_id', company).order('id').range(from, to)
    ),
  ]);
  const segments: BusinessSegment[] = sg.map((s) => ({
    companyId: company,
    id: String(s.id),
    code: String(s.code),
    name: String(s.name),
    isActive: !!s.is_active,
  }));
  return { accounts, mappings, segments, parties: tp.map(mapSupabaseThirdParty) };
}
export async function saveMapping(m: Mapping) {
  const db = getRequiredSupabase();
  const { error } =
    await (m.account_id || m.segment_id
      ? db.from('lc_mappings').upsert(m, { onConflict: 'company_id,key' })
      : db.from('lc_mappings').delete().eq('company_id', m.company_id).eq('key', m.key));
  if (error) throw Error(error.message);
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
async function documentByUuid(company: string, uuid: string, db = getRequiredSupabase()) {
  // Los UID fiscales pueden venir en mayúsculas o minúsculas. Escapar comodines de ILIKE.
  const pattern = uuid.replace(/[\\%_]/g, (c) => '\\' + c);
  const { data, error } = await db.from('cfdi_documents').select('*').eq(
    'company_id',
    company,
  ).ilike('uuid', pattern).maybeSingle();
  if (error) throw Error(error.message);
  return data ? mapSupabaseCfdi(data) : undefined;
}
export function parseFiscalSource(company: Company, p: Proposal) {
  const xml = p.data.xml ?? fail('Falta el XML en el origen.');
  const parsed = parseCfdiXmlString(xml, { requireStamp: true });
  const row = buildParsedCfdiInsertRow('lc_' + p.id, company.id, parsed, documentDirection(p), xml);
  return { row, document: mapSupabaseCfdi(row) };
}
async function journalHeader(company: string, id: string, db = getRequiredSupabase()) {
  const { data: pol, error } = await db.from('polizas').select('id,folio,tipo,fecha').eq(
    'company_id',
    company,
  ).eq('id', id).single();
  if (error || !pol) fail(error?.message || 'Póliza original no disponible.');
  return { ...pol, fecha: getTodayLocalIso(new Date(pol.fecha)) };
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
export async function preview(
  company: Company,
  id: string,
  options: ReviewOptions,
  db = getRequiredSupabase(),
): Promise<Plan> {
  if (!validDate(options.date)) fail('Selecciona una fecha contable válida.');
  const [event, configuration] = await Promise.all([
    db.from('lc_proposals').select(FIELDS).eq('company_id', company.id).eq('id', id).single(),
    catalog(company.id, db),
    assertSupabasePeriodOpen(
      company.id,
      Number(options.date.slice(0, 4)),
      Number(options.date.slice(5, 7)),
      db,
    ),
  ]);
  if (event.error || !event.data) fail(event.error?.message || 'Propuesta no disponible.');
  const p = event.data, d = p.data;
  const previousJournalDate = p.previous_poliza_id
    ? (await journalHeader(company.id, p.previous_poliza_id, db)).fecha
    : undefined;
  let cfdi: CfdiDocument | undefined, insertCfdi: Record<string, unknown> | undefined;
  const relevant = !d.opening && !['cancelled', 'excluded'].includes(d.state);
  if (d.foreign && p.kind.startsWith('purchase') && d.state === 'active') {
    await resolveOriginalPdf(company.id, { event: p.id, support: d.support ?? '' }, db);
  }
  const uuid = options.repUuid || d.uuid;
  if (relevant && isFiscal(p)) {
    if (uuid) cfdi = await documentByUuid(company.id, uuid, db);
    if (cfdi?.xmlRaw && d.xml && cfdi.xmlRaw.trim() !== d.xml.trim()) {
      fail('La bóveda y el origen contienen XML diferentes para este UUID.');
    }
    if (!cfdi && d.xml && !options.repUuid) {
      const source = parseFiscalSource(company, p);
      insertCfdi = source.row;
      cfdi = source.document;
    }
  } else if (relevant && d.foreign && p.kind.startsWith('purchase')) {
    insertCfdi = await foreignRow(
      company,
      p,
      configuration.parties.find((t) => t.id === options.thirdPartyId),
    );
    const literal = (value: string) => value.replace(/[\\%_]/g, (c) => '\\' + c);
    const manual = await db.from('cfdi_documents').select('id,folio,emisor_nombre,uuid').eq(
      'company_id',
      company.id,
    )
      .eq('is_foreign_no_cfdi', true).eq('tipo_comprobante', p.kind === 'purchase_credit' ? 'E' : 'I').eq(
        'direction',
        'RECIBIDO',
      )
      .ilike('folio', literal(d.reference.trim())).not('uuid', 'ilike', 'EXT-LC-%').ilike(
        'emisor_nombre',
        literal(String(insertCfdi.emisor_nombre)),
      ).limit(1);
    if (manual.error) throw Error(manual.error.message);
    if (manual.data?.length) {
      fail(
        'Ya existe un documento extranjero de este proveedor con el mismo folio y clase en la bóveda. Coteja el registro existente.',
      );
    }
    cfdi = await documentByUuid(company.id, String(insertCfdi.uuid), db);
    if (
      cfdi &&
      (!cfdi.isForeignNoCfdi || cfdi.polizaId && cfdi.polizaId !== p.previous_poliza_id ||
        cfdi.moneda !== d.currency || cfdi.total !== d.amount ||
        cfdi.emisorNombre !== insertCfdi.emisor_nombre)
    ) fail('El folio extranjero ya identifica otro documento. Revisa la bóveda.');
  }
  const ids = new Set(
    [
      cfdi?.uuidRelacionado,
      ...(cfdi?.relatedDocs ?? []).map((r) => r.idDocumento),
      d.relatedUuid,
      ...(d.applications ?? []).map((a) => a.uuid),
    ].filter((u): u is string => !!u).map((u) => u.toUpperCase()),
  );
  const documents: CfdiDocument[] = [];
  if (relevant) {
    for (const id of ids) {
      const found = await documentByUuid(company.id, id, db);
      if (found) documents.push(found);
    }
  }
  const overrides = cfdi ? await fetchRelatedCfdiOverrides(db, cfdi, { requireSuccessfulLookup: true }) : {};
  const rules = cfdi ? await supabaseAccountingRules.listAccountingRules(company.id, db) : [];
  if (cfdi?.direction === 'RECIBIDO') {
    const counterpart = cfdi.emisorRfc.toUpperCase();
    const sat = await db.from('sat_efos_69b').select('situacion').eq('rfc', counterpart).limit(1);
    if (sat.error) throw Error(sat.error.message);
    for (
      const tp of [
        undefined,
        ...configuration.parties.filter((t) => t.rfc.toUpperCase() === counterpart),
      ]
    ) {
      const check = checkCfdi69BBlock(cfdi, tp?.estatus69B, sat.data?.[0]?.situacion ?? null);
      if (check.isBlocked) fail(check.reason || 'Revisión 69-B requerida.');
    }
  }
  const context = p.status === 'pending' && ['receipt', 'payment', 'advance', 'advance_apply', 'advance_refund', 'transfer'].includes(p.kind)
    ? await db.rpc('lc_review_context', { p_company: company.id, p_event: id })
    : null;
  if (context?.error) throw Error(reviewError(context.error.message, !!d.foreign));
  return buildLibreCargaProposal(p, {
    ...context?.data,
    companyId: company.id,
    companyRfc: company.rfc,
    previousJournalDate,
    ...configuration,
    documents,
    cfdi,
    insertCfdi,
    overrides: { ...overrides, rules },
    locked: false,
    options,
  });
}
export async function decide(
  company: Company,
  p: Proposal,
  options: ReviewOptions,
  action: 'approve' | 'reject',
  reason: string,
  shown?: Plan,
  db = getRequiredSupabase(),
  compute = preview,
) {
  if (action === 'reject' && !reason.trim()) fail('Captura el motivo de rechazo.');
  const { data: current, error: readError } = await db.from('lc_proposals').select('status,poliza_id').eq(
    'company_id',
    company.id,
  ).eq('id', p.id).single();
  if (readError || !current) fail(readError?.message || 'No se encontró la propuesta de esta empresa.');
  if (
    (action === 'approve' && ['approved', 'linked'].includes(current.status)) ||
    (action === 'reject' && current.status === 'rejected')
  ) return current;
  if (!['blocked', 'pending'].includes(current.status)) {
    fail('La propuesta ya fue resuelta por otra revisión.');
  }
  if (action === 'approve' && !shown) fail('Revisa los movimientos antes de aprobar.');
  if (
    action === 'approve' &&
    JSON.stringify(await compute(company, p.id, options, db)) !== JSON.stringify(shown)
  ) fail('Cambió la propuesta o su catálogo. Vuelve a calcular y revisar.');
  const { data, error } = await db.rpc('lc_review', {
    p_company: company.id,
    p_event: p.id,
    p_action: action,
    p_reason: reason.trim(),
    p_poliza: shown?.poliza ?? null,
    p_movements: shown?.movements ?? [],
    p_cfdi: shown?.cfdi ?? null,
  });
  if (error) {
    throw Error(reviewError(error.message, !!p.data.foreign));
  }
  const status = typeof data === 'object' && data && 'status' in data ? data.status : null;
  if (action === 'approve' ? !['approved', 'linked'].includes(String(status)) : status !== 'rejected') {
    fail('La propuesta se resolvió con otro estado. Actualiza la bandeja.');
  }
  return data;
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
