import { supabase } from '../supabase';

async function countTableExactForCompany(table: 'polizas' | 'cfdi_documents', companyId: string): Promise<number> {
  if (!supabase) return 0;
  const { count, error } = await supabase.from(table).select('id', { count: 'exact', head: true }).eq('company_id', companyId);
  return error ? 0 : (count ?? 0);
}

export async function fetchCompanyCountsBatched(
  companyIds: string[]
): Promise<{ polMap: Map<string, number>; cfdiMap: Map<string, number> }> {
  const polMap = new Map<string, number>();
  const cfdiMap = new Map<string, number>();
  if (companyIds.length === 0) return { polMap, cfdiMap };

  if (supabase && typeof supabase.rpc === 'function') {
    try {
      const readPage = async (page: number) => {
        const { data, error } = await supabase!.rpc('admin_list_companies_paginated', {
          p_page: page, p_page_size: 100, p_search: '', p_owner_type: 'ALL', p_fiel_filter: 'ALL'
        });
        if (error || !data || typeof data !== 'object') return null;
        return data as { items?: Array<{ id?: unknown; polizasCount?: unknown; cfdisCount?: unknown }>; totalPages?: unknown };
      };
      const first = await readPage(1);
      if (first?.items) {
        const ingest = (items: Array<{ id?: unknown; polizasCount?: unknown; cfdisCount?: unknown }>) => {
          for (const item of items) {
            if (!item.id) continue;
            const id = String(item.id);
            polMap.set(id, Number(item.polizasCount ?? 0));
            cfdiMap.set(id, Number(item.cfdisCount ?? 0));
          }
        };
        ingest(first.items);
        const totalPages = Math.min(20, Math.max(1, Number(first.totalPages ?? 1)));
        if (totalPages > 1) {
          const rest = await Promise.all(
            Array.from({ length: totalPages - 1 }, (_, idx) => readPage(idx + 2))
          );
          for (const pageRes of rest) {
            if (pageRes?.items) ingest(pageRes.items);
          }
        }
      }
    } catch {
      // Fallback a conteos individuales por empresa cuando RPC no está disponible
    }
  }

  const missingIds = companyIds.filter((cid) => !polMap.has(cid) || !cfdiMap.has(cid));
  const BATCH_SIZE = 20;
  for (let i = 0; i < missingIds.length; i += BATCH_SIZE) {
    const batch = missingIds.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (cid) => {
        const [polCnt, cfdiCnt] = await Promise.all([
          countTableExactForCompany('polizas', cid),
          countTableExactForCompany('cfdi_documents', cid)
        ]);
        polMap.set(cid, polCnt);
        cfdiMap.set(cid, cfdiCnt);
      })
    );
  }
  return { polMap, cfdiMap };
}
