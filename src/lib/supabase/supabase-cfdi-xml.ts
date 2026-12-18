import { needsRepTaxXml } from '../../shared/engine/cfdi-json';
import type { getRequiredSupabase } from '../supabase';
import { chunkArray } from './supabase-pagination';

// La nómina necesita XML para sus conceptos. Los REP antiguos lo necesitan para recuperar fecha y desglose.
export async function hydrateCfdiXml(
  client: ReturnType<typeof getRequiredSupabase>,
  companyId: string,
  rows: Array<Record<string, unknown>>,
  includePayroll = true
) {
  const missing = rows.filter(r => {
    if (r.xml_raw || !r.id) return false;
    const noDate = r.fecha_pago === null || r.fecha_pago === '';
    if (r.tipo_comprobante === 'N') return includePayroll || noDate;
    return r.tipo_comprobante === 'P' && (noDate || r.related_docs === null || needsRepTaxXml(r.related_docs) ||
      (Array.isArray(r.related_docs) && !r.related_docs.length));
  });
  for (const group of chunkArray(missing, 100)) {
    const { data, error } = await client.from('cfdi_documents').select('id, xml_raw')
      .eq('company_id', companyId).in('id', group.map(r => String(r.id)));
    if (error) throw new Error('No se pudo recuperar el XML para determinar los pagos del periodo.');
    const byId = new Map((data ?? []).map(item => [item.id, item.xml_raw]));
    for (const row of group) {
      if (!byId.has(String(row.id))) throw new Error('Faltan comprobantes para calcular los pagos del periodo.');
      row.xml_raw = byId.get(String(row.id));
    }
  }
}
