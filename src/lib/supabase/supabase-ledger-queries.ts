import { getRequiredSupabase } from '../supabase';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import { POLIZAS_EN_SALDOS } from './supabase-movement-summary';

export async function fetchLedgerRows(
  companyId: string, idsArray: string[],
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
        .or(POLIZAS_EN_SALDOS, { referencedTable: 'polizas' })
        .eq('polizas.ejercicio', ejercicio);
      query = isRange
        ? query.gte('polizas.periodo', periodo).lte('polizas.periodo', effectiveTo)
        : query.eq('polizas.periodo', periodo);
      return query
        .in('account_id', idChunk)
        .order('id', { ascending: true })
        .range(from, to);
    });
    rows.push(...chunkRows);
  }
  return rows;
}
