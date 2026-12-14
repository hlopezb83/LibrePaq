import { getRequiredSupabase } from '../supabase';
import type { CustomInpcEntry } from '../../shared/types/fiscal.types';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';
import { mapSupabaseCompany } from './supabase-mappers';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import { supabaseAccountingRules } from './supabase-accounting-rules';
import { supabaseFiscalAndAssets } from './supabase-fiscal-assets';

const CFDI_ANNUAL_PROJECTION =
  'id, company_id, uuid, fecha, fecha_pago, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, uuid_relacionado, status_sat, poliza_id, deductible_pct, is_foreign_no_cfdi, tax_breakdown, related_docs' as const;

export async function loadAnnualInputs(
  sb: ReturnType<typeof getRequiredSupabase>, company: ReturnType<typeof mapSupabaseCompany>, targetYear: number,
  listFiscalLosses: (companyId: string) => Promise<FiscalLossCarryforward[]>
) {
  const [rawAccounts, movs, nextJanMovs, snapRes, taxRes, rawAssets, rawCfdis, rules, lossCarryforwards, thirdParties, customInpcRes] = await Promise.all([
    fetchAllRows(async (from, to) =>
      sb.from('accounts').select('*').eq('company_id', company.id).order('code', { ascending: true }).order('id', { ascending: true }).range(from, to)
    ),
    fetchAllRows(async (from, to) =>
      sb.from('poliza_movements')
        .select('poliza_id, account_id, cargo, abono, referencia, concepto, polizas!inner(company_id, ejercicio, periodo, origin)')
        .eq('polizas.company_id', company.id)
        .lte('polizas.ejercicio', targetYear)
        .order('id', { ascending: true })
        .range(from, to)
    ),
    fetchAllRows(async (from, to) =>
      sb.from('poliza_movements')
        .select('poliza_id, account_id, cargo, abono, referencia, concepto, polizas!inner(company_id, ejercicio, periodo, origin)')
        .eq('polizas.company_id', company.id)
        .eq('polizas.ejercicio', targetYear + 1)
        .eq('polizas.periodo', 1)
        .order('id', { ascending: true })
        .range(from, to)
    ),
    sb.from('annual_tax_snapshots').select('*').eq('company_id', company.id).eq('ejercicio', targetYear).maybeSingle(),
    sb.from('tax_parameters').select('*').eq('company_id', company.id).eq('ejercicio', targetYear).order('periodo', { ascending: false }),
    fetchAllRows(async (from, to) =>
      sb.from('fixed_assets').select('*').eq('company_id', company.id).order('fecha_adquisicion', { ascending: true }).order('id', { ascending: true }).range(from, to)
    ),
    fetchAllRows(async (from, to) =>
      sb
        .from('cfdi_documents')
        .select(CFDI_ANNUAL_PROJECTION)
        .eq('company_id', company.id)
        .order('fecha', { ascending: false }).order('id', { ascending: true })
        .range(from, to)
    ),
    supabaseAccountingRules.listAccountingRules(company.id),
    listFiscalLosses(company.id),
    supabaseFiscalAndAssets.getThirdParties(company.id),
    sb.from('custom_inpc_entries').select('year, month, inpc_value').eq('company_id', company.id)
  ]);

  const nominaIds = rawCfdis
    .filter((r) => r.tipo_comprobante === 'N' && r.id)
    .map((r) => String(r.id));
  const xmlById = new Map<string, string>();
  if (nominaIds.length > 0) {
    for (const idChunk of chunkArray(nominaIds, 100)) {
      const { data: xmlRows } = await sb.from('cfdi_documents').select('id, xml_raw').in('id', idChunk);
      for (const xr of xmlRows || []) {
        if (xr.xml_raw) xmlById.set(String(xr.id), xr.xml_raw);
      }
    }
  }
  const rawCfdiRows: Array<Record<string, unknown>> = rawCfdis.map((r) => ({
    ...r,
    xml_raw: xmlById.get(String(r.id)) ?? ''
  }));

  const customInpcEntries: Array<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>> = (
    (customInpcRes.error ? [] : customInpcRes.data) ?? []
  ).map((r) => ({
    year: Number(r.year),
    month: Number(r.month),
    inpcValue: Number(r.inpc_value)
  }));
  return {
    rawAccounts, movs, nextJanMovs, snapRes, taxRes, rawAssets, rules, lossCarryforwards,
    thirdParties, rawCfdiRows, customInpcEntries
  };
}
