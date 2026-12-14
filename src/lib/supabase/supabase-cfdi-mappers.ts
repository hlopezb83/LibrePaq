import { supabase } from '../supabase';
import { chunkArray } from '../../shared/array-utils';
import { buildRelatedCfdiOverridesFromRows, type RelatedCfdiDbRowLike } from '../../shared/engine/auto-poliza-related';
import type { CfdiDocument } from '../../shared/types';
export { insertForeignNoCfdiWithClient } from './supabase-cfdi-foreign';
export { buildParsedCfdiInsertRow } from './supabase-cfdi-import';
import { type PolizaSummaryLookup } from './supabase-cfdi-document';
export { type PolizaSummaryLookup, mapSupabaseCfdi } from './supabase-cfdi-document';

/** Consulta por lotes los folios/tipos de póliza asociados a una lista de CFDIs. */
export async function fetchCfdiPolizaLookup(
  rows: Array<Record<string, unknown>>
): Promise<PolizaSummaryLookup> {
  const lookup: PolizaSummaryLookup = new Map();
  if (!supabase || rows.length === 0) return lookup;

  const polizaIds = Array.from(
    new Set(
      rows
        .map((r) => (r.poliza_id ? String(r.poliza_id) : ''))
        .filter((id) => id.length > 0)
    )
  );
  if (polizaIds.length === 0) return lookup;

  for (const chunk of chunkArray(polizaIds, 150)) {
    const { data, error } = await supabase
      .from('polizas')
      .select('id, tipo, folio')
      .in('id', chunk);
    if (error) {
      console.warn('[Supabase] No se pudieron resolver folios de póliza para CFDIs:', error.message);
      continue;
    }
    for (const p of (data || []) as Array<{ id: string; tipo?: string; folio?: number }>) {
      lookup.set(p.id, { tipo: p.tipo, folio: p.folio });
    }
  }
  return lookup;
}

export async function fetchRelatedCfdiOverrides(
  client: import('@supabase/supabase-js').SupabaseClient,
  cfdi: Pick<CfdiDocument, 'companyId' | 'tipoComprobante' | 'relatedDocs' | 'uuidRelacionado'>,
  options?: { requireSuccessfulLookup: boolean }
) {
  if (cfdi.tipoComprobante !== 'P' && cfdi.tipoComprobante !== 'E') {
    return {};
  }
  const relUuids = Array.from(
    new Set(
      [...(cfdi.relatedDocs?.map((d) => d.idDocumento) ?? []), ...(cfdi.uuidRelacionado ? [cfdi.uuidRelacionado] : [])]
        .map((u) => u.trim())
        .filter(Boolean)
    )
  );
  if (relUuids.length === 0) return {};
  const lookupKeys = Array.from(new Set(relUuids.flatMap((u) => [u, u.toUpperCase(), u.toLowerCase()])));
  const { data: relRows, error: relatedError } = await client
    .from('cfdi_documents')
    .select(
      'uuid, status_sat, moneda, tipo_cambio, metodo_pago, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, concepto_principal, clave_prod_serv, emisor_nombre, uso_cfdi, deductible_pct, xml_raw'
    )
    .eq('company_id', cfdi.companyId)
    .in('uuid', lookupKeys);
  if (relatedError && options?.requireSuccessfulLookup) throw new Error(relatedError.message);
  const rows = (relRows ?? []) as RelatedCfdiDbRowLike[];
  return buildRelatedCfdiOverridesFromRows(rows, cfdi.tipoComprobante, relUuids.length);
}
