import { supabase } from '../supabase';
import { assertSupabasePeriodOpen } from './supabase-polizas';

const isMissingRpcErr = (err: { code?: string; message?: string } | null | undefined): boolean =>
  Boolean(
    err &&
      /42883|PGRST202|does not exist|Could not find the function/i.test(`${err.code ?? ''} ${err.message ?? ''}`)
  );

export async function executeDeleteBankStatementLine(
  lineId: string,
  deps?: {
    client?: NonNullable<typeof supabase> | null;
    assertPeriodOpen?: typeof assertSupabasePeriodOpen;
  }
): Promise<{
  companyId: string;
  accountId: string;
  lineYear: number;
  linePeriod: number;
}> {
  const client = deps?.client !== undefined ? deps.client : supabase;
  const checkPeriodOpen = deps?.assertPeriodOpen ?? assertSupabasePeriodOpen;
  if (!client) throw new Error('Supabase no disponible');

  const { data: bLine, error: fetchErr } = await client
    .from('bank_statement_lines')
    .select('company_id, account_id, ejercicio, periodo')
    .eq('id', lineId)
    .maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message);
  if (!bLine) throw new Error('Movimiento bancario no encontrado');

  const companyId = String(bLine.company_id);
  const accountId = String(bLine.account_id);
  const lineYear = Number(bLine.ejercicio) || 2026;
  const linePeriod = Number(bLine.periodo) || 10;
  await checkPeriodOpen(companyId, lineYear, linePeriod);

  if (typeof client.rpc === 'function') {
    const { data: rpcData, error: rpcErr } = await client.rpc('delete_bank_statement_line_atomic', {
      p_company_id: companyId,
      p_bank_line_id: lineId
    });
    if (!rpcErr && rpcData) {
      return { companyId, accountId, lineYear, linePeriod };
    }
    if (rpcErr && !isMissingRpcErr(rpcErr)) {
      throw new Error(rpcErr.message);
    }
  }

  await executeUnmatchBankLine(lineId, deps);

  const { error: matchDelErr } = await client
    .from('bank_statement_matches')
    .delete()
    .eq('bank_line_id', lineId)
    .eq('company_id', companyId);
  if (matchDelErr) throw new Error(matchDelErr.message);

  const { error: delErr } = await client
    .from('bank_statement_lines')
    .delete()
    .eq('id', lineId)
    .eq('company_id', companyId);
  if (delErr) throw new Error(delErr.message);

  return { companyId, accountId, lineYear, linePeriod };
}

export async function executeUnmatchBankLine(
  lineId: string,
  deps?: {
    client?: NonNullable<typeof supabase> | null;
    assertPeriodOpen?: typeof assertSupabasePeriodOpen;
  }
): Promise<{
  companyId: string;
  accountId: string;
  lineYear: number;
  linePeriod: number;
}> {
  const client = deps?.client !== undefined ? deps.client : supabase;
  const checkPeriodOpen = deps?.assertPeriodOpen ?? assertSupabasePeriodOpen;
  if (!client) throw new Error('Supabase no disponible');
  const { data: bLine, error: fetchErr } = await client
    .from('bank_statement_lines')
    .select('company_id, account_id, ejercicio, periodo')
    .eq('id', lineId)
    .maybeSingle();

  if (fetchErr) throw new Error(fetchErr.message);
  if (!bLine) throw new Error('Movimiento bancario no encontrado');
  const companyId = String(bLine.company_id);
  const accountId = String(bLine.account_id);
  const lineYear = Number(bLine.ejercicio) || 2026;
  const linePeriod = Number(bLine.periodo) || 10;
  await checkPeriodOpen(companyId, lineYear, linePeriod);

  if (typeof client.rpc === 'function') {
    const { data: rpcData, error: rpcErr } = await client.rpc('unmatch_bank_group_atomic', {
      p_company_id: companyId,
      p_bank_line_id: lineId
    });
    if (!rpcErr && rpcData) {
      return { companyId, accountId, lineYear, linePeriod };
    }
    if (rpcErr && !isMissingRpcErr(rpcErr)) {
      throw new Error(rpcErr.message);
    }
  }

  const lineIds = new Set<string>([lineId]);
  const movIds = new Set<string>();
  const MAX_HOPS = 50;

  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const prevLines = lineIds.size;
    const prevMovs = movIds.size;
    const lineList = Array.from(lineIds);

    const { data: lineRows, error: lErr } = await client
      .from('bank_statement_lines')
      .select('matched_movement_id')
      .eq('company_id', companyId)
      .in('id', lineList)
      .not('matched_movement_id', 'is', null);
    if (lErr) throw new Error(lErr.message);
    for (const r of lineRows ?? []) {
      if (r.matched_movement_id) movIds.add(String(r.matched_movement_id));
    }

    const { data: matchRows, error: mErr } = await client
      .from('bank_statement_matches')
      .select('movement_id')
      .eq('company_id', companyId)
      .in('bank_line_id', lineList);
    if (mErr) throw new Error(mErr.message);
    for (const r of matchRows ?? []) {
      if (r.movement_id) movIds.add(String(r.movement_id));
    }

    if (movIds.size > 0) {
      const movList = Array.from(movIds);
      const { data: revLineRows, error: rlErr } = await client
        .from('bank_statement_lines')
        .select('id')
        .eq('company_id', companyId)
        .in('matched_movement_id', movList);
      if (rlErr) throw new Error(rlErr.message);
      for (const r of revLineRows ?? []) {
        if (r.id) lineIds.add(String(r.id));
      }

      const { data: revMatchRows, error: rmErr } = await client
        .from('bank_statement_matches')
        .select('bank_line_id')
        .eq('company_id', companyId)
        .in('movement_id', movList);
      if (rmErr) throw new Error(rmErr.message);
      for (const r of revMatchRows ?? []) {
        if (r.bank_line_id) lineIds.add(String(r.bank_line_id));
      }
    }

    if (lineIds.size === prevLines && movIds.size === prevMovs) break;
  }

  const allLineIds = Array.from(lineIds);
  const allMovIds = Array.from(movIds);

  const { data: groupLines, error: glErr } = await client
    .from('bank_statement_lines')
    .select('id, ejercicio, periodo')
    .eq('company_id', companyId)
    .in('id', allLineIds);
  if (glErr) throw new Error(glErr.message);
  for (const gl of groupLines ?? []) {
    await checkPeriodOpen(companyId, Number(gl.ejercicio) || lineYear, Number(gl.periodo) || linePeriod);
  }

  if (allMovIds.length > 0) {
    const { data: movPolRows, error: mpErr } = await client
      .from('poliza_movements')
      .select('id, polizas!inner(company_id, ejercicio, periodo)')
      .in('id', allMovIds);
    if (mpErr) throw new Error(mpErr.message);
    for (const row of (movPolRows ?? []) as Array<Record<string, unknown>>) {
      const pol = Array.isArray(row.polizas) ? row.polizas[0] : (row.polizas as Record<string, unknown> | undefined);
      if (pol?.ejercicio && pol?.periodo) {
        await checkPeriodOpen(companyId, Number(pol.ejercicio), Number(pol.periodo));
      }
    }
  }

  const { error: matchDelErr } = await client
    .from('bank_statement_matches')
    .delete()
    .in('bank_line_id', allLineIds)
    .eq('company_id', companyId);
  if (matchDelErr) throw new Error(matchDelErr.message);

  if (allMovIds.length > 0) {
    const { error: movDelErr } = await client
      .from('bank_statement_matches')
      .delete()
      .in('movement_id', allMovIds)
      .eq('company_id', companyId);
    if (movDelErr) throw new Error(movDelErr.message);
  }

  const { error: updErr } = await client
    .from('bank_statement_lines')
    .update({ matched_movement_id: null })
    .in('id', allLineIds)
    .eq('company_id', companyId);
  if (updErr) throw new Error(updErr.message);

  return { companyId, accountId, lineYear, linePeriod };
}
