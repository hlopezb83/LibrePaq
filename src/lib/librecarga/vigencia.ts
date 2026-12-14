import type { CfdiDocument } from '../../shared/types';
import type { getRequiredSupabase } from '../supabase';
import { chunkArray } from '../supabase/supabase-pagination';
import { hasLibreCargaPdf } from './acceso';

// Sin fichas de LibreCarga la consulta termina en memoria, también en empresas independientes.
export async function markReversedForeign(
  client: ReturnType<typeof getRequiredSupabase>,
  companyId: string,
  docs: CfdiDocument[],
): Promise<CfdiDocument[]> {
  const candidates = docs.filter(hasLibreCargaPdf).map((d) => d.id);
  if (!candidates.length) return docs;
  const reversed = new Set<string>();
  for (const batch of chunkArray(candidates, 150)) {
    const { data, error } = await client.rpc('lc_reversed_foreign', {
      p_company: companyId,
      p_documents: batch,
    });
    if (error) throw Error('No se pudo comprobar la vigencia de las compras de LibreCarga.');
    for (const id of data ?? []) reversed.add(id);
  }
  return docs.map((doc) => reversed.has(doc.id) ? { ...doc, libreCargaReversed: true } : doc);
}
