import { chunkArray } from '../../shared/array-utils';
import { supabase } from '../supabase';
import { fetchAllRows } from './supabase-pagination';

const DEFAULT_FIRM_NAME = 'Despacho Contable y Fiscal Integral S.C.';

export async function resolveClientDespachoNameWithClient(company: {
  id: string;
  organizationId?: string | null;
}): Promise<string | null> {
  if (!supabase || !company.id) return null;
  try {
    const { data: rpcName, error: rpcErr } = await supabase.rpc('get_company_despacho_name', {
      p_company_id: company.id
    });
    if (!rpcErr) {
      return typeof rpcName === 'string' && rpcName.trim().length > 0 ? rpcName.trim() : null;
    }

    const { data: brand } = await supabase
      .from('despacho_deliverable_branding')
      .select('firm_name')
      .eq('scope_key', `comp_${company.id}`)
      .maybeSingle();
    const firmName = typeof brand?.firm_name === 'string' ? brand.firm_name.trim() : '';
    if (firmName && firmName !== DEFAULT_FIRM_NAME) return firmName;

    if (company.organizationId) {
      const { data: org } = await supabase
        .from('organizations')
        .select('name')
        .eq('id', company.organizationId)
        .maybeSingle();
      const orgName = typeof org?.name === 'string' ? org.name.trim() : '';
      if (orgName) return orgName;
    }
    return firmName || null;
  } catch {
    return null;
  }
}

export async function clearSegmentMovementsInCloud(
  segmentId: string,
  companyId: string
): Promise<void> {
  if (!supabase) return;
  const movRows = await fetchAllRows(async (from, to) =>
    supabase!
      .from('poliza_movements')
      .select('id, polizas!inner(company_id)')
      .eq('business_segment_id', segmentId)
      .eq('polizas.company_id', companyId)
      .order('id', { ascending: true })
      .range(from, to)
  );
  const movIds = (movRows as Array<{ id?: unknown }>)
    .map((r) => (typeof r.id === 'string' ? r.id : ''))
    .filter(Boolean);

  for (const idChunk of chunkArray(movIds, 150)) {
    const { error } = await supabase
      .from('poliza_movements')
      .update({ business_segment_id: null })
      .in('id', idChunk);
    if (error) throw new Error(error.message);
  }
}
