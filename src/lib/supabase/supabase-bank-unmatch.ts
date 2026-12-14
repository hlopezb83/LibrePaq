import { supabase } from '../supabase';
import { assertSupabasePeriodOpen } from './supabase-polizas';
import { isMissingRpcErr, executeUnmatchBankLine } from './supabase-bank-reversal';
export { executeUnmatchBankLine } from './supabase-bank-reversal';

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
