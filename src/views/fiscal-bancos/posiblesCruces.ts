import { toCents } from '../../shared/engine/invariants-and-math';
import type { BankReconciliationResponse } from '../../shared/types';

// Solo orientar. Nunca marcar una póliza automáticamente por fecha e importe.
export function possibleMatches(data: BankReconciliationResponse) {
  const books = new Map<string, typeof data.bookMovements>();
  for (const m of data.bookMovements) {
    if (m.isMatched) continue;
    const key = m.fecha.slice(0, 10) + '/' + toCents(m.abonoContable - m.cargoContable);
    const group = books.get(key);
    if (group) group.push(m);
    else books.set(key, [m]);
  }
  const results = new Map<string, typeof data.bookMovements>();
  for (const l of data.statementLines) {
    if (l.matchedMovementId || l.usdApplied !== undefined) continue;
    const matches = books.get(l.fecha.slice(0, 10) + '/' + toCents(l.cargoBanco - l.abonoBanco));
    if (matches) results.set(l.id, matches);
  }
  return results;
}
