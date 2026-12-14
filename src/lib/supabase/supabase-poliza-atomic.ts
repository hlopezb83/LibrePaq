import { supabase } from '../supabase';

export const isMissingPolizaRpc = (err: { code?: string; message?: string } | null) =>
  /42883|PGRST202|does not exist|Could not find the function|ENOTFOUND ci-mock\.supabase\.co/i.test(
    `${err?.code ?? ''} ${err?.message ?? ''}`
  );

export async function callUpsertPolizaAtomicRpc(
  companyId: string,
  poliza: Record<string, unknown>,
  movements: unknown[],
  cfdiUuids: string[]
): Promise<{ used: boolean; folio?: number; reviewStatus?: string }> {
  if (!supabase || typeof supabase.rpc !== 'function') return { used: false };
  const { data, error } = await supabase.rpc('upsert_poliza_atomic', {
    p_company_id: companyId,
    p_poliza: poliza,
    p_movements: movements,
    p_cfdi_uuids: cfdiUuids
  });
  if (!error && data) {
    const parsed = data as { folio?: number; reviewStatus?: string };
    return { used: true, folio: Number(parsed.folio || 1), reviewStatus: parsed.reviewStatus };
  }
  if (error && !isMissingPolizaRpc(error)) throw new Error(error.message);
  return { used: false };
}
