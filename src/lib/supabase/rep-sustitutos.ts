import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CfdiDocument } from '../../shared/types';
import { chunkArray } from '../../shared/array-utils';

const links = z.record(z.string(), z.object({
  uuid: z.string(), folio: z.string().min(1), polizaId: z.string().min(1).nullable(),
  polizaFolio: z.string().nullable().optional()
}));

// La página del original y la del sustituto pueden ser distintas. Resolver por
// empresa, sin descargar otro XML, sin cambiar polizaId ni simular una baja SAT.
export async function identificarSustitutos(
  client: SupabaseClient, company: string, docs: CfdiDocument[]
) {
  const reps = docs.filter(d => d.tipoComprobante === 'P');
  if (reps.some(d => d.companyId !== company)) throw Error('Hay comprobantes de otra empresa.');
  for (const part of chunkArray(reps, 100)) {
    const { data, error } = await client.rpc('erp_rep_sustitutos', {
      p_company: company, p_ids: part.map(d => d.id)
    });
    const parsed = links.safeParse(data);
    if (error || !parsed.success) {
      throw Error('No se pudieron verificar los REP sustitutos en la Bóveda. Vuelve a consultar antes de contabilizar.');
    }
    for (const doc of part) {
      if (Object.hasOwn(parsed.data, doc.id)) doc.repSustituto = parsed.data[doc.id]!;
    }
  }
}
