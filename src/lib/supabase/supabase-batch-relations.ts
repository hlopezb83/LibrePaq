import { relatedInvoices } from './query-contracts';
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildRelatedCfdiOverridesFromRows, type RelatedCfdiDbRowLike } from '../../shared/engine/auto-poliza-related';
import type { CfdiDocument } from '../../shared/types';
import { fetchRelatedCfdiOverrides } from './supabase-cfdi-mappers';
import { chunkArray } from './supabase-pagination';

export async function prefetchRelatedCfdiOverridesMap(
  client: SupabaseClient | null,
  cfdis: Iterable<CfdiDocument>
): Promise<Map<string, Awaited<ReturnType<typeof fetchRelatedCfdiOverrides>>>> {
  const result = new Map<string, Awaited<ReturnType<typeof fetchRelatedCfdiOverrides>>>();
  if (!client) return result;
  const targetCfdis = Array.from(cfdis).filter((c) => c.tipoComprobante === 'P' || c.tipoComprobante === 'E');
  if (targetCfdis.length === 0) return result;

  const uuidsByCompany = new Map<string, Set<string>>();
  const relUuidsByCfdiId = new Map<string, string[]>();
  for (const cfdi of targetCfdis) {
    const relUuids = Array.from(
      new Set(
        [...(cfdi.relatedDocs?.map((d) => d.idDocumento) ?? []), ...(cfdi.uuidRelacionado ? [cfdi.uuidRelacionado] : [])]
          .map((u) => u.trim())
          .filter(Boolean)
      )
    );
    relUuidsByCfdiId.set(cfdi.id, relUuids);
    if (relUuids.length === 0) continue;
    const set = uuidsByCompany.get(cfdi.companyId) ?? new Set<string>();
    for (const u of relUuids) set.add(u);
    uuidsByCompany.set(cfdi.companyId, set);
  }

  const rowByCompanyUuid = new Map<string, RelatedCfdiDbRowLike>();
  for (const [companyId, uuidSet] of uuidsByCompany.entries()) {
    const lookupKeys = Array.from(new Set(Array.from(uuidSet).flatMap((u) => [u, u.toUpperCase(), u.toLowerCase()])));
    for (const chunk of chunkArray(lookupKeys, 150)) {
      const { data: relRows } = await client
        .from('cfdi_documents')
        .select(
          'uuid, status_sat, moneda, tipo_cambio, metodo_pago, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, concepto_principal, clave_prod_serv, emisor_nombre, uso_cfdi, deductible_pct, xml_raw'
        )
        .eq('company_id', companyId)
        .in('uuid', chunk);
      for (const row of relatedInvoices.parse(relRows ?? [])) {
        const key = row.uuid ? `${companyId}:${String(row.uuid).trim().toUpperCase()}` : '';
        if (key) rowByCompanyUuid.set(key, row);
      }
    }
  }

  for (const cfdi of targetCfdis) {
    const relUuids = relUuidsByCfdiId.get(cfdi.id) ?? [];
    if (relUuids.length === 0) {
      result.set(cfdi.id, {});
      continue;
    }
    const matchedRows: RelatedCfdiDbRowLike[] = [];
    for (const u of relUuids) {
      const found = rowByCompanyUuid.get(`${cfdi.companyId}:${u.toUpperCase()}`);
      if (found) matchedRows.push(found);
    }
    result.set(cfdi.id, buildRelatedCfdiOverridesFromRows(matchedRows, cfdi.tipoComprobante, relUuids.length));
  }
  return result;
}
