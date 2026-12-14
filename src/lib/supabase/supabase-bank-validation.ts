import { readRows, readRowId, readJoinedPeriod, readDbAmount } from './validated-rows';
import { getRequiredSupabase } from '../supabase';
import {
  checkBankMovementSignCompatibility,
  validateBankLineAmounts as validateSupabaseBankLineAmounts
} from '../../shared/engine/bank-reconciliation-validation.engine';
import { fetchAllRows } from './supabase-pagination';
import { assertMovementNotAlreadyMatched } from './supabase-bank-helpers';
import { assertSupabasePeriodOpen } from './supabase-polizas';

export { checkBankMovementSignCompatibility, validateSupabaseBankLineAmounts };

export interface VerifiedBankBookMovement {
  id: string;
  polizaId: string;
  accountId: string;
  cargo: number;
  abono: number;
  ejercicio?: number;
  periodo?: number;
}

export async function fetchAllMatchedMovementIdsAcrossPeriods(
  companyId: string
): Promise<Set<string>> {
  const sb = getRequiredSupabase();
  const [lineRows, n1Rows] = await Promise.all([
    fetchAllRows(async (from, to) =>
      sb
        .from('bank_statement_lines')
        .select('id, matched_movement_id')
        .eq('company_id', companyId)
        .not('matched_movement_id', 'is', null)
        .order('id', { ascending: true })
        .range(from, to)
    ),
    fetchAllRows(async (from, to) =>
      sb
        .from('bank_statement_matches')
        .select('bank_line_id, movement_id')
        .eq('company_id', companyId)
        .order('id', { ascending: true })
        .range(from, to)
    )
  ]);

  const activeLineIds = new Set<string>();
  const matchedIds = new Set<string>();
  for (const r of readRows(lineRows, companyId)) {
    if (r.id) activeLineIds.add(readRowId(r.id));
    if (r.matched_movement_id) matchedIds.add(readRowId(r.matched_movement_id));
  }
  for (const r of readRows(n1Rows, companyId)) {
    if (r.bank_line_id && r.movement_id && activeLineIds.has(readRowId(r.bank_line_id))) {
      matchedIds.add(readRowId(r.movement_id));
    }
  }
  return matchedIds;
}

export async function fetchVerifiedMovementsForCompany(
  companyId: string,
  movementIds: readonly string[]
): Promise<Map<string, VerifiedBankBookMovement>> {
  const result = new Map<string, VerifiedBankBookMovement>();
  if (movementIds.length === 0) return result;
  const sb = getRequiredSupabase();
  const uniqueIds = [...new Set(movementIds.filter(Boolean))];
  for (let i = 0; i < uniqueIds.length; i += 200) {
    const chunk = uniqueIds.slice(i, i + 200);
    const { data, error } = await sb
      .from('poliza_movements')
      .select('id, poliza_id, account_id, cargo, abono, polizas!inner(company_id, ejercicio, periodo)')
      .in('id', chunk)
      .eq('polizas.company_id', companyId);
    if (error) throw new Error(error.message);
    for (const row of readRows(data ?? [])) {
      const pol = readJoinedPeriod(row.polizas, companyId);
      const id = readRowId(row.id);
      if (!chunk.includes(id)) throw Error('Movimiento ajeno a la consulta bancaria.');
      result.set(id, {
        id,
        polizaId: readRowId(row.poliza_id),
        accountId: readRowId(row.account_id),
        cargo: readDbAmount(row.cargo),
        abono: readDbAmount(row.abono),
        ejercicio: pol.ejercicio,
        periodo: pol.periodo
      });
    }
  }
  return result;
}

export async function executeManualBankMatch(
  lineId: string,
  movementId: string
): Promise<{ companyId: string; accountId: string; lineYear: number; linePeriod: number }> {
  const sb = getRequiredSupabase();
  const { data: bLine, error: fetchErr } = await sb
    .from('bank_statement_lines')
    .select('company_id, account_id, ejercicio, periodo, cargo_banco, abono_banco, matched_movement_id')
    .eq('id', lineId)
    .maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message);
  if (!bLine) throw new Error('Movimiento bancario no encontrado');
  if (bLine.matched_movement_id) throw new Error('La línea bancaria ya está conciliada');

  const companyId = String(bLine.company_id);
  const accountId = String(bLine.account_id);
  const lineYear = Number(bLine.ejercicio) || 2026;
  const linePeriod = Number(bLine.periodo) || 10;
  await assertSupabasePeriodOpen(companyId, lineYear, linePeriod);
  await assertMovementNotAlreadyMatched(companyId, movementId, lineId);

  const movMap = await fetchVerifiedMovementsForCompany(companyId, [movementId]);
  const mov = movMap.get(movementId);
  if (!mov) throw new Error('El movimiento contable no existe o no pertenece a la empresa activa.');
  if (mov.ejercicio && mov.periodo) {
    await assertSupabasePeriodOpen(companyId, mov.ejercicio, mov.periodo);
  }
  if (mov.accountId !== accountId) {
    throw new Error('El movimiento contable no pertenece a la cuenta bancaria seleccionada.');
  }
  const signCheck = checkBankMovementSignCompatibility({
    cargoBanco: Number(bLine.cargo_banco || 0),
    abonoBanco: Number(bLine.abono_banco || 0),
    cargoContable: mov.cargo,
    abonoContable: mov.abono
  });
  if (!signCheck.compatible) {
    throw new Error('El signo del movimiento contable no es compatible con el cargo/abono bancario.');
  }
  if (Math.abs(signCheck.bankAmountCents - signCheck.bookAmountCents) > 5) {
    throw new Error('El importe bancario y el movimiento contable deben coincidir (tolerancia ±$0.05).');
  }

  const { error: updErr } = await sb
    .from('bank_statement_lines')
    .update({ matched_movement_id: movementId })
    .eq('id', lineId)
    .eq('company_id', companyId)
    .is('matched_movement_id', null);
  if (updErr) throw new Error(updErr.message);

  return { companyId, accountId, lineYear, linePeriod };
}
