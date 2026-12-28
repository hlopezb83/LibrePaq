import { readRows } from './validated-rows';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getCfdiCounterpartyRfc } from '../../shared/engine/auto-poliza-batch';
import type { CfdiDocument } from '../../shared/types';
import { mapSupabaseCfdi } from './supabase-cfdi-mappers';
import { chunkArray } from './supabase-pagination';
import { preloadAutoPolizaBatchContext, type AutoPolizaBatchContext } from './supabase-cfdi-poliza';
import { prefetchRelatedCfdiOverridesMap } from './supabase-batch-relations';
import { identificarSustitutos } from './rep-sustitutos';

async function fetchSat69BSituacionByRfcs(
  client: SupabaseClient | null,
  rfcs: string[]
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (!client || rfcs.length === 0) return result;
  for (const chunk of chunkArray(Array.from(new Set(rfcs)), 150)) {
    try {
      const { data, error } = await client
        .from('sat_efos_69b')
        .select('rfc, situacion')
        .in('rfc', chunk);
      if (error || !data) continue;
      for (const row of readRows(data)) {
        if (row.rfc && row.situacion) {
          result.set(String(row.rfc).trim().toUpperCase(), String(row.situacion).trim().toUpperCase());
        }
      }
    } catch {
      // ignore if table absent in mocks
    }
  }
  return result;
}

export async function loadBatchDocuments(client: SupabaseClient | null, cfdiIds: string[]) {
  const uuidById = new Map<string, string>();
  const cfdiById = new Map<string, CfdiDocument>();
  const contextByCompanyId = new Map<string, AutoPolizaBatchContext>();

  if (client && cfdiIds.length > 0) {
    for (const idChunk of chunkArray(cfdiIds, 100)) {
      const { data: metaRows } = await client
        .from('cfdi_documents')
        .select('*')
        .in('id', idChunk);
      for (const r of readRows(metaRows || [])) {
        const mapped = mapSupabaseCfdi(r);
        cfdiById.set(mapped.id, mapped);
        if (mapped.uuid) uuidById.set(mapped.id, mapped.uuid);
      }
    }

    const uniqueCompanyIds = Array.from(new Set(Array.from(cfdiById.values()).map((c) => c.companyId)));
    for (const cid of uniqueCompanyIds) {
      await identificarSustitutos(client, cid, [...cfdiById.values()].filter(d => d.companyId === cid));
      contextByCompanyId.set(cid, await preloadAutoPolizaBatchContext(cid, client));
    }
  }

  const allRfcs = Array.from(cfdiById.values())
    .filter((c) => c.direction !== 'EMITIDO')
    .map((c) => getCfdiCounterpartyRfc(c))
    .filter(Boolean);
  // 69-B: siempre se consulta el padrón (DEFINITIVO bloquea incluso con allowEfos69B).
  const [sat69bMap, relatedCfdiOverrides] = await Promise.all([
    fetchSat69BSituacionByRfcs(client, allRfcs),
    prefetchRelatedCfdiOverridesMap(client, cfdiById.values())
  ]);
  for (const ctx of contextByCompanyId.values()) {
    ctx.prefetchedCfdisById = cfdiById;
    ctx.sat69bByRfc = sat69bMap;
    ctx.relatedCfdiOverrides = relatedCfdiOverrides;
  }
  return { uuidById, cfdiById, contextByCompanyId, sat69bMap, relatedCfdiOverrides };
}
