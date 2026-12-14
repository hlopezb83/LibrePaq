import { getRequiredSupabase } from '../supabase';
import { buildLedgerAccountFilter } from '../../shared/engine/ledger-descendants';
import { chunkArray, fetchAllRows } from './supabase-pagination';

export async function fetchLedgerRows(
  companyId: string, idsArray: string[], ledgerAccountCodeById: ReadonlyMap<string, string>,
  ejercicio: number, periodo: number, effectiveTo: number, isRange: boolean
) {

  interface SupabasePolizaMovementRow {
    id: string;
    poliza_id: string;
    account_id: string;
    account_code: string;
    account_name: string;
    referencia: string | null;
    concepto: string | null;
    cfdi_uuid: string | null;
    cargo: number | string;
    abono: number | string;
    polizas: {
      id: string;
      company_id: string;
      ejercicio: number;
      periodo: number;
      tipo: string;
      folio: number;
      fecha: string;
    } | null;
  }

  const rows: SupabasePolizaMovementRow[] = [];
  for (const idChunk of chunkArray(idsArray, 100)) {
    const codeChunk = idChunk
      .map((id) => ledgerAccountCodeById.get(id))
      .filter((c): c is string => Boolean(c));
    const orFilter = buildLedgerAccountFilter(idChunk, codeChunk);
    const chunkRows = await fetchAllRows(async (from, to) => {
      let query = getRequiredSupabase()
        .from('poliza_movements')
        .select(`
          id,
          poliza_id,
          account_id,
          account_code,
          account_name,
          referencia,
          concepto,
          cfdi_uuid,
          cargo,
          abono,
          polizas!inner(id, company_id, ejercicio, periodo, tipo, folio, fecha)
        `)
        .eq('polizas.company_id', companyId)
        .eq('polizas.ejercicio', ejercicio);
      query = isRange
        ? query.gte('polizas.periodo', periodo).lte('polizas.periodo', effectiveTo)
        : query.eq('polizas.periodo', periodo);
      return query
        .or(orFilter)
        .order('id', { ascending: true })
        .range(from, to);
    });
    rows.push(...chunkRows);
  }
  return rows;
}
