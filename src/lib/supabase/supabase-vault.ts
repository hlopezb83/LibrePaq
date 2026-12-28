import { getRequiredSupabase } from '../supabase';
import { vaultBlock, vaultIndex, orderVaultRows, type VaultReader } from '../../shared/vault-query';
import { markReversedForeign } from '../librecarga/vigencia';
import { fetchCfdiPolizaLookup, mapSupabaseCfdi } from './supabase-cfdi-mappers';
import { hydrateCfdiXml } from './supabase-cfdi-xml';
import { identificarSustitutos } from './rep-sustitutos';

import { journalIndex, orderJournal, type JournalReader } from '../../shared/journal-query';
import { readRows } from './validated-rows';
import { mapSupabasePoliza } from './supabase-polizas-mappers';

import { metricValue, type CountReader } from '../../shared/workspace-count';

async function mapPage(companyId: string, ids: string[], rows: Record<string, unknown>[], xml = false) {
  const client = getRequiredSupabase();
  if (!xml) await hydrateCfdiXml(client, companyId, rows);
  const lookup = await fetchCfdiPolizaLookup(rows);
  const docs = orderVaultRows(companyId, ids, rows.map(row => mapSupabaseCfdi(row, lookup)));
  await identificarSustitutos(client, companyId, docs);
  return markReversedForeign(client, companyId, docs);
}

export const supabaseVault: VaultReader & JournalReader & CountReader = {
  async getWorkspaceCount(p_company, metric, y, m, account = '') {
    const { data, error } = await getRequiredSupabase().rpc('erp_count', { p_company, metric, y, m, account });
    if (error) throw error;
    return metricValue.parse(data);
  },
  async getJournalIndex(company, filters) {
    const { data, error } = await getRequiredSupabase().rpc('erp_journal_index', { p_company: company, filters });
    if (error) throw error;
    return journalIndex.parse(data);
  },
  async getJournalRows(company, ids) {
    const { data, error } = await getRequiredSupabase().rpc('erp_journal_rows', {
      p_company: company, ids: vaultBlock.parse(ids)
    });
    if (error) throw error;
    const rows = readRows(data, company).map(p => mapSupabasePoliza(p,
      readRows(p.poliza_movements), readRows(p.poliza_cfdis)));
    return orderJournal(company, ids, rows);
  },
  async getVaultIndex(companyId, filters) {
    const { data, error } = await getRequiredSupabase().rpc('erp_cfdi_index', {
      p_company: companyId, filters: { ...filters, preview: true }
    });
    if (error) throw error;
    const index = vaultIndex.parse(data);
    const result: unknown = data;
    if (!result || typeof result !== 'object' || !('first' in result)) return index;
    const rows = readRows(result.first, companyId);
    const first = await mapPage(companyId, index.ids.slice(0, 100), rows);
    return { ...index, first };
  },
  async getVaultRows(companyId, ids, xml = false) {
    const client = getRequiredSupabase();
    const fields = 'id,company_id,uuid,fecha,fecha_pago,tipo_comprobante,direction,serie,folio,emisor_rfc,emisor_nombre,receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,moneda,tipo_cambio,subtotal,descuento,iva_trasladado,isr_retenido,iva_retenido,total,metodo_pago,forma_pago,uso_cfdi,uuid_relacionado,status_sat,validacion_efos,es_cancelable,estatus_cancelacion,poliza_id,deductible_pct,is_foreign_no_cfdi,tax_breakdown,related_docs,exportacion,informacion_global,carta_porte,tipo_cambio_invalido,art5_iva_classification';
    const query = client.from('cfdi_documents');
    const { data, error } = await (xml ? query.select('*') : query.select(fields))
      .eq('company_id', companyId).in('id', vaultBlock.parse(ids));
    if (error) throw error;
    return mapPage(companyId, ids, readRows(data, companyId), xml);
  }
};
