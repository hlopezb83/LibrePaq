import { readRows, readJoinedPeriod, readRowId } from './validated-rows';
import { periods } from './query-contracts';
import { supabase } from '../supabase';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import { MESES_SAT } from '../../shared/sat-constants';
import { chunkArray, fetchAllRows } from './supabase-pagination';
import { clearBankMatchesForMovements } from './supabase-bank-match-cleanup';
import { assertSupabasePeriodOpen } from './supabase-polizas';
import { type CloudReclassifyAccountInput, type CloudReclassifyAccountResult, recordReclassification, tryReclassifyAccounts } from './supabase-reclassify-rpc';
export { type CloudReclassifyAccountInput, type CloudReclassifyAccountResult } from './supabase-reclassify-rpc';

async function assertBankPeriodsOpen(
  client: NonNullable<typeof supabase>, companyId: string, column: 'matched_movement_id' | 'id', ids: string[]
) {
  const { data, error } = await client.from('bank_statement_lines')
    .select('ejercicio, periodo')
    .eq('company_id', companyId)
    .in(column, ids);
  if (error) throw new Error(error.message);
  for (const { ejercicio, periodo } of periods.parse(data || [])) {
    if (ejercicio && periodo) await assertSupabasePeriodOpen(companyId, ejercicio, periodo);
  }
}

export const supabasePolizasReclassify = {
  async reclassifyAccountMovements(
    input: CloudReclassifyAccountInput
  ): Promise<CloudReclassifyAccountResult> {
    const client = supabase;
    if (!client) throw new Error('Supabase no disponible');

    const rpc = await tryReclassifyAccounts(client, input);
    if ('updatedMovementsCount' in rpc) return rpc;
    const { pFrom, pTo } = rpc;

    const { data: accRows, error: accErr } = await client
      .from('accounts')
      .select('id, code, name, is_affectable, currency')
      .eq('company_id', input.companyId)
      .in('id', [input.fromAccountId, input.toAccountId]);

    if (accErr) throw new Error(accErr.message);

    const fromAcc = (accRows || []).find((a) => a.id === input.fromAccountId);
    const toAcc = (accRows || []).find((a) => a.id === input.toAccountId);

    if (!fromAcc) throw new Error('La cuenta origen no existe en el catálogo de esta empresa.');
    if (!toAcc) throw new Error('La cuenta destino no existe en el catálogo de esta empresa.');
    if (!fromAcc.is_affectable) {
      throw new Error(`La cuenta origen ${fromAcc.code} es acumuladora y no afectable.`);
    }
    if (!toAcc.is_affectable) {
      throw new Error(`La cuenta destino ${toAcc.code} es acumuladora y no afectable.`);
    }
    const fromCur = String(fromAcc.currency || 'MXN');
    const toCur = String(toAcc.currency || 'MXN');
    assertAccountingInvariant(
      fromCur === toCur,
      'CURRENCY_MISMATCH',
      `No se puede reclasificar entre cuentas de distinta moneda (${fromCur} vs ${toCur}).`
    );

    const rawMovRows = await fetchAllRows(async (from, to) =>
      client
        .from('poliza_movements')
        .select('id, poliza_id, polizas!inner(id, company_id, ejercicio, periodo, origin)')
        .eq('account_id', input.fromAccountId)
        .eq('polizas.company_id', input.companyId)
        .eq('polizas.ejercicio', input.ejercicio)
        .gte('polizas.periodo', pFrom)
        .lte('polizas.periodo', pTo)
        .order('id', { ascending: true })
        .range(from, to)
    );
    const movRows = rawMovRows.filter((row) => row.polizas?.origin !== 'CIERRE_ANUAL');

    const { data: lockRows, error: lockErr } = await client
      .from('period_locks')
      .select('periodo')
      .eq('company_id', input.companyId)
      .eq('ejercicio', input.ejercicio)
      .eq('is_locked', true);

    if (lockErr) throw new Error(lockErr.message);

    const lockedPeriods = new Set((lockRows || []).map((r) => Number(r.periodo)));

    if (movRows.length === 0) {
      if (input.periodFrom !== undefined && input.periodTo !== undefined && pFrom === pTo && lockedPeriods.has(pFrom)) {
        const mesNombre = MESES_SAT.find((m) => m.periodo === pFrom)?.nombre || `Periodo ${pFrom}`;
        throw new Error(
          `El periodo contable ${mesNombre} ${input.ejercicio} está CERRADO con candado fiscal.`
        );
      }
      return { updatedMovementsCount: 0, affectedPolizasCount: 0 };
    }

    const matchingIds: string[] = [];
    const polizaIdSet = new Set<string>();

    for (const row of readRows(movRows)) {
      const pol = readJoinedPeriod(row.polizas, input.companyId, input.ejercicio);
      const per = pol.periodo;
      if (lockedPeriods.has(per)) {
        const mesNombre = MESES_SAT.find((m) => m.periodo === per)?.nombre || `Periodo ${per}`;
        throw new Error(
          `El periodo contable ${mesNombre} ${input.ejercicio} está CERRADO con candado fiscal. No es posible reclasificar movimientos en periodos bloqueados.`
        );
      }
      matchingIds.push(readRowId(row.id));
      polizaIdSet.add(readRowId(row.poliza_id));
    }

    const movementChunks = chunkArray(matchingIds, 100);
    const bankLineIds = new Set<string>();
    for (const idChunk of movementChunks) {
      const { data: mRows, error: mErr } = await client
        .from('bank_statement_matches')
        .select('bank_line_id')
        .eq('company_id', input.companyId)
        .in('movement_id', idChunk);
      if (mErr) throw new Error(mErr.message);
      for (const r of readRows(mRows || [])) {
        if (r.bank_line_id) bankLineIds.add(readRowId(r.bank_line_id));
      }
      await assertBankPeriodsOpen(client, input.companyId, 'matched_movement_id', idChunk);
    }
    for (const lineChunk of chunkArray(Array.from(bankLineIds), 100)) {
      await assertBankPeriodsOpen(client, input.companyId, 'id', lineChunk);
    }

    const move = (ids: string[], account: typeof fromAcc) => client
      .from('poliza_movements')
      .update({ account_id: account.id, account_code: account.code, account_name: account.name })
      .in('id', ids);
    const updatedChunks: string[][] = [];
    for (const chunk of movementChunks) {
      const { error } = await move(chunk, toAcc);
      if (error) {
        for (const previous of updatedChunks) await move(previous, fromAcc);
        throw new Error(error.message);
      }
      updatedChunks.push(chunk);
    }

    // P1-08: se limpian los cruces bancarios (1-a-1 y N-a-1) por bank_line_id sin filtrar por cuenta '102'.
    for (const idChunk of movementChunks) {
      await clearBankMatchesForMovements(idChunk);
    }

    return recordReclassification(input, rpc, {
      updatedMovementsCount: matchingIds.length,
      affectedPolizasCount: polizaIdSet.size
    }, { fromAccountCode: fromAcc.code, toAccountCode: toAcc.code });
  }
};
