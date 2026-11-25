import { getRequiredSupabase } from '../supabase';

/**
 * P1-08: desvincula toda línea bancaria ligada (1-a-1 o N-a-1) a los movimientos dados y elimina sus cruces
 * en `bank_statement_matches` por `bank_line_id` (no solo por `movement_id`), sin filtrar por cuenta '102'.
 * Evita cruces huérfanos cuando una línea N-a-1 pierde uno de sus movimientos.
 */
export async function clearBankMatchesForMovements(movementIds: readonly string[]): Promise<string[]> {
  if (movementIds.length === 0) return [];
  const sb = getRequiredSupabase();
  const ids = [...movementIds];

  const { data: matchRows, error: matchSelErr } = await sb
    .from('bank_statement_matches')
    .select('bank_line_id')
    .in('movement_id', ids);
  if (matchSelErr) throw new Error(matchSelErr.message);

  const { data: directRows, error: directSelErr } = await sb
    .from('bank_statement_lines')
    .select('id')
    .in('matched_movement_id', ids);
  if (directSelErr) throw new Error(directSelErr.message);

  const lineIds = Array.from(
    new Set([
      ...((matchRows ?? []) as Array<{ bank_line_id?: string | null }>).map((r) => r.bank_line_id),
      ...((directRows ?? []) as Array<{ id?: string | null }>).map((r) => r.id)
    ].filter((id): id is string => Boolean(id)))
  );

  if (lineIds.length > 0) {
    const { error: lineClearErr } = await sb
      .from('bank_statement_lines')
      .update({ matched_movement_id: null })
      .in('id', lineIds);
    if (lineClearErr) throw new Error(lineClearErr.message);

    const { error: delByLineErr } = await sb.from('bank_statement_matches').delete().in('bank_line_id', lineIds);
    if (delByLineErr) throw new Error(delByLineErr.message);
  }

  const { error: delMatchErr } = await sb.from('bank_statement_matches').delete().in('movement_id', ids);
  if (delMatchErr) throw new Error(delMatchErr.message);
  return lineIds;
}
