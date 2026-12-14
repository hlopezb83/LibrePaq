import { readRows, readRowId } from './validated-rows';
import { supabase } from '../supabase';
import { chunkArray } from './supabase-pagination';

export async function clearSupabaseBankMatchesForPoliza(
  companyId: string,
  polizaId: string,
  movIds: readonly string[]
): Promise<void> {
  if (!supabase) return;

  const affectedLineIds = new Set<string>();
  const { data: byPoliza, error: byPolErr } = await supabase
    .from('bank_statement_matches')
    .select('bank_line_id')
    .eq('company_id', companyId)
    .eq('poliza_id', polizaId);
  if (byPolErr) throw new Error(byPolErr.message);
  for (const row of readRows(byPoliza ?? [], companyId)) {
    if (row.bank_line_id) affectedLineIds.add(readRowId(row.bank_line_id));
  }

  for (const idChunk of chunkArray(movIds, 100)) {
    const { data: byMov, error: byMovErr } = await supabase
      .from('bank_statement_matches')
      .select('bank_line_id')
      .eq('company_id', companyId)
      .in('movement_id', idChunk);
    if (byMovErr) throw new Error(byMovErr.message);
    for (const row of readRows(byMov ?? [], companyId)) {
      if (row.bank_line_id) affectedLineIds.add(readRowId(row.bank_line_id));
    }

    const { error: unmatchMovErr } = await supabase
      .from('bank_statement_lines')
      .update({ matched_movement_id: null })
      .eq('company_id', companyId)
      .in('matched_movement_id', idChunk);
    if (unmatchMovErr) throw new Error(unmatchMovErr.message);
  }

  const lineIdList = Array.from(affectedLineIds);
  for (const lineChunk of chunkArray(lineIdList, 100)) {
    const { error: unmatchLineErr } = await supabase
      .from('bank_statement_lines')
      .update({ matched_movement_id: null })
      .eq('company_id', companyId)
      .in('id', lineChunk);
    if (unmatchLineErr) throw new Error(unmatchLineErr.message);
    const { error: delLineMatchErr } = await supabase
      .from('bank_statement_matches')
      .delete()
      .eq('company_id', companyId)
      .in('bank_line_id', lineChunk);
    if (delLineMatchErr) throw new Error(delLineMatchErr.message);
  }
  const { error: delPolMatchErr } = await supabase
    .from('bank_statement_matches')
    .delete()
    .eq('company_id', companyId)
    .eq('poliza_id', polizaId);
  if (delPolMatchErr) throw new Error(delPolMatchErr.message);
}
