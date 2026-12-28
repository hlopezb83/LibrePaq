import { apiClient } from './api-client';
import { consultarCruces, type Impact } from './aviso-cruces';
import { checkReviewMode, reviewAccess, type BankPeriod } from './bank-review';
import { isCloudBackendActive } from './supabase';
import { fetchActiveN1MatchedMap } from './supabase/supabase-bank-helpers';
import type { BankReconciliationResponse, BankStatementLine, Poliza } from '../shared/types';

type Pair = { line: BankStatementLine; movement: string };
type Group = { line: BankStatementLine; folios: string[] };
type Result = { impact: Impact; pairs: Pair[]; groups: Group[] };

/** La línea principal de un grupo también puede apuntar a una partida individual. */
function separarCruces(
  data: BankReconciliationResponse, journal: string, banks: Poliza['movements'], links: Map<string,string[]>
) {
  const pairs: Pair[] = [], groups: Group[] = [];
  const books = new Map(data.bookMovements.filter(b => b.isMatched).map(b => [b.movementId,b]));
  const ids = new Set(banks.map(b => b.id).filter(id => books.get(id)?.polizaId === journal));
  const seen = new Set<string>();
  const duplicate = new Set<string>();
  const counts = new Map<string,number>();
  for (const line of data.statementLines) {
    if (seen.has(line.id)) duplicate.add(line.id);
    seen.add(line.id);
    const movement = line.matchedMovementId;
    if (movement) counts.set(movement,(counts.get(movement) ?? 0) + 1);
  }
  for (const line of data.statementLines) {
    if (duplicate.has(line.id) || line.companyId !== data.account.companyId || line.accountId !== data.account.id) continue;
    const movements = links.get(line.id);
    if (movements?.length) {
      if (!movements.some(id => ids.has(id))) continue;
      const visible = movements.flatMap(id => books.get(id)?.polizaFolio || []);
      groups.push({line, folios: [...new Set(visible)]});
    } else if (line.matchedMovementId && ids.has(line.matchedMovementId) && counts.get(line.matchedMovementId) === 1) {
      pairs.push({line, movement:line.matchedMovementId});
    }
  }
  return {pairs, groups};
}

export async function detalleCruces(
  scope: BankPeriod, journal: string, banks: Poliza['movements'], actor: string, signal: AbortSignal
): Promise<Result> {
  const { company, account, year, month } = scope;
  const review = checkReviewMode();
  const empty = (impact: Impact): Result => ({impact, pairs:[], groups:[]});
  if (review) {
    const access = await reviewAccess(company);
    if (!access.bank || access.legacy) return empty({status:'denied'});
  }
  signal.throwIfAborted();
  const impact = await consultarCruces({company, journal, actor});
  if (impact.status !== 'verified' || !review || banks.some(b => b.accountId !== account) ||
    (!impact.grouped && !impact.individual)) return empty(impact);
  signal.throwIfAborted();
  const data = await apiClient.getBankReconciliation(company, account, year, month);
  if (data.account.companyId !== company || data.account.id !== account ||
    data.ejercicio !== year || data.periodo !== month) return empty({status:'stale'});
  if (data.account.currency !== 'MXN') return empty(impact);
  signal.throwIfAborted();
  let links = new Map<string,string[]>();
  if (impact.grouped) {
    if (!isCloudBackendActive()) return empty(impact);
    const lines = data.statementLines.filter(l => l.companyId === company && l.accountId === account);
    links = (await fetchActiveN1MatchedMap(company, new Set(lines.map(l => l.id)))).byLineId;
  }
  const detail = separarCruces(data,journal,banks,links);
  if (detail.pairs.length > impact.individual || detail.groups.length > impact.grouped) return empty({status:'stale'});
  return {impact, ...detail};
}
