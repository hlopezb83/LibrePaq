import { reviewError } from './erroresRevision';
import { getRequiredSupabase } from '../supabase';
import { supabaseAccountingRules } from '../supabase/supabase-accounting-rules';
import {
  buildParsedCfdiInsertRow,
  fetchRelatedCfdiOverrides,
  mapSupabaseCfdi,
} from '../supabase/supabase-cfdi-mappers';
import { assertSupabasePeriodOpen } from '../supabase/supabase-polizas-locks';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import { foreignRow } from './extranjero';
import { resolveOriginalPdf } from './pdf';
import { checkCfdi69BBlock } from '../../shared/engine/auto-poliza-batch';
import type { CfdiDocument, Company } from '../../shared/types';
import { documentDirection } from './documentos';
import { buildLibreCargaProposal, isFiscal, validDate } from './propuesta';
import type { Plan, Proposal, ReviewOptions } from './types';
import { fail } from './cuentas';
import { catalog } from './catalogos';
import { FIELDS, journalHeader } from './consultas';
import { reviewDecision } from './decisiones';
import { classificationRules } from './reclasificacion';
import { fetchAllRows } from '../supabase/supabase-pagination';
export { catalog, mappingOptions, saveMapping } from './catalogos';
export { companyLink, inbox, issueCode, pageSize, previousJournal, profit, repCandidates, revoke } from './consultas';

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
  const reclassRules = relevant && !d.foreign && p.status === 'pending' && p.kind.startsWith('purchase')
    ? await classificationRules(company.id, db) : [];
  const original = documents.length === 1 && p.kind === 'purchase_credit' ? documents[0] : undefined;
  const originalCosts = [];
  if (original?.polizaId && reclassRules.some((r) => r.active)) {
    const journal = await journalHeader(company.id, original.polizaId, db);
    const rows = await fetchAllRows((from, to) =>
      db.from('poliza_movements').select('id,account_id,business_segment_id,cfdi_uuid,cargo')
        .eq('poliza_id', journal.id).order('id').range(from, to));
    const shipments = new Map<string, string>();
    for (let i = 0; i < rows.length; i += 50) {
      const links = await db.from('lc_shipments').select('movement_id,shipment_id').eq('company_id', company.id)
        .in('movement_id', rows.slice(i, i + 50).map((row) => row.id));
      if (links.error) throw Error(links.error.message);
      for (const link of links.data) shipments.set(link.movement_id, link.shipment_id);
    }
    for (const row of rows) {
      if (row.cfdi_uuid?.toUpperCase() !== original.uuid.toUpperCase() || row.cargo <= 0) continue;
      if (configuration.accounts.some(a => a.id === row.account_id && ['COSTOS','GASTOS'].includes(a.type))) {
        originalCosts.push({ accountId: row.account_id, segmentId: row.business_segment_id, shipmentId: shipments.get(row.id) });
      }
    }
  }
  return buildLibreCargaProposal(p, {
    ...context?.data,
    companyId: company.id,
    companyRfc: company.rfc,
    previousJournalDate,
    ...configuration,
    classificationRules: reclassRules,
    originalCosts,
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
  return reviewDecision(company, p, options, action, reason, shown, db, compute);
}
