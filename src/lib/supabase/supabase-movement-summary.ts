import { getRequiredSupabase, isCiMockRpcFallbackError } from '../supabase';
import { type JoinedPolizaMovementInput } from '../../shared/engine/financial-reports.engine';
import { fetchAllRows } from './supabase-pagination';

// PostgREST filtra antes de paginar y conserva RLS. Las aprobadas siempre
// cuentan, por lo que sólo las demás necesitan comprobar el padrón por fila.
export const POLIZAS_EN_SALDOS = 'review_status.eq.APROBADA,poliza_en_saldos.eq.true';

interface MovementSummaryRpcRow {
  account_id: string;
  ejercicio: number;
  periodo: number;
  origin: string | null;
  cargo: number | string | null;
  abono: number | string | null;
}

export const isMissingSummaryRpc = (err: { code?: string; message?: string } | null | undefined): boolean =>
  Boolean(
    err &&
      (isCiMockRpcFallbackError(err) ||
        /42883|PGRST202|does not exist|Could not find the function/i.test(
          `${err.code ?? ''} ${err.message ?? ''}`
        ))
  );

export async function fetchRpcPaginated<T>(
  runPage: () => PromiseLike<{ data: T[] | null; error: { code?: string; message?: string } | null }> & {
    range?: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string; message?: string } | null }>;
  }
): Promise<{ data: T[] | null; error: { code?: string; message?: string } | null }> {
  const sb = getRequiredSupabase();
  if (typeof sb.rpc !== 'function') {
    return { data: null, error: { code: 'PGRST202', message: 'rpc not available' } };
  }
  const initial = runPage();
  if (typeof initial?.range !== 'function') {
    return initial;
  }
  const pageSize = 1000;
  const rows: T[] = [];
  const firstPage = await initial.range(0, pageSize - 1);
  if (firstPage.error) return { data: null, error: firstPage.error };
  const firstItems = Array.isArray(firstPage.data) ? firstPage.data : [];
  rows.push(...firstItems);
  let offset = pageSize;
  while (firstItems.length === pageSize) {
    const nextBuilder = runPage();
    if (typeof nextBuilder?.range !== 'function') break;
    const nextPage = await nextBuilder.range(offset, offset + pageSize - 1);
    if (nextPage.error) return { data: null, error: nextPage.error };
    const page = Array.isArray(nextPage.data) ? nextPage.data : [];
    rows.push(...page);
    if (page.length < pageSize) break;
    offset += pageSize;
  }
  return { data: rows, error: null };
}

/**
 * Obtiene movimientos agregados en SQL (`get_company_movement_summary_rpc`) mapeados a
 * `JoinedPolizaMovementInput`, evitando descargar decenas de miles de partidas crudas.
 */
export async function fetchCompanyMovementSummary(
  companyId: string,
  maxEjercicio: number
): Promise<JoinedPolizaMovementInput[]> {
  const { data: rpcRows, error: rpcErr } = await fetchRpcPaginated<MovementSummaryRpcRow>(() =>
    getRequiredSupabase().rpc('get_company_movement_summary_rpc', {
      p_company_id: companyId,
      p_max_ejercicio: maxEjercicio
    })
  );
  if (!rpcErr && Array.isArray(rpcRows)) {
    return rpcRows.map((r) => ({
      account_id: String(r.account_id),
      cargo: Number(r.cargo || 0),
      abono: Number(r.abono || 0),
      polizas: {
        company_id: companyId,
        ejercicio: Number(r.ejercicio),
        periodo: Number(r.periodo),
        origin: r.origin ?? 'MANUAL'
      }
    }));
  }
  if (rpcErr && !isMissingSummaryRpc(rpcErr)) {
    throw new Error(rpcErr.message || 'Error al consultar resumen de movimientos.');
  }

  return fetchAllRows(async (from, to) =>
    getRequiredSupabase()
      .from('poliza_movements')
      .select('account_id, cargo, abono, polizas!inner(company_id, ejercicio, periodo, origin)')
      .eq('polizas.company_id', companyId)
      .or(POLIZAS_EN_SALDOS, { referencedTable: 'polizas' })
      .lte('polizas.ejercicio', maxEjercicio)
      .order('id', { ascending: true })
      .range(from, to)
  );
}
