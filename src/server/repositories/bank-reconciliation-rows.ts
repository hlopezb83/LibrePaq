import { isOnOrBeforeCutoff } from '../../shared/engine/bank-line-dedup';
import type { BankReconciliationResponse, BankStatementLine } from '../../shared/types';

export interface SqliteBookRow {
  movement_id: string;
  poliza_id: string;
  poliza_folio: string;
  fecha: string;
  ejercicio: number;
  periodo: number;
  referencia: string;
  concepto: string;
  cargo: number;
  abono: number;
}

export function buildSqliteReconRows(params: {
  allMappedLines: BankStatementLine[];
  bookRows: readonly SqliteBookRow[];
  matchedMovementIds: ReadonlySet<string>;
  n1MovsByLineId: ReadonlyMap<string, string[]>;
  ejercicio: number;
  periodo: number;
}): {
  statementLines: BankStatementLine[];
  bookMovements: BankReconciliationResponse['bookMovements'];
} {
  const { matchedMovementIds, n1MovsByLineId, ejercicio, periodo } = params;
  // P1-07: corte histórico `<= (ejercicio, periodo)`; nunca solo igualdad de periodo.
  const allMappedLines = params.allMappedLines.filter((l) => isOnOrBeforeCutoff(l.ejercicio, l.periodo, ejercicio, periodo));
  const bookRows = params.bookRows.filter((b) =>
    isOnOrBeforeCutoff(Number(b.ejercicio), Number(b.periodo), ejercicio, periodo)
  );
  const isCurrent = (y: number, p: number) => y === ejercicio && p === periodo;
  const currentPeriodMovIds = new Set(
    bookRows.filter((b) => isCurrent(Number(b.ejercicio), Number(b.periodo))).map((b) => b.movement_id)
  );

  const statementLines = allMappedLines.filter(
    (l) =>
      isCurrent(l.ejercicio, l.periodo) ||
      !l.matchedMovementId ||
      currentPeriodMovIds.has(l.matchedMovementId) ||
      (n1MovsByLineId.get(l.id) ?? []).some((mid) => currentPeriodMovIds.has(mid))
  );

  const matchedInCurrentLineMovIds = new Set<string>();
  for (const l of statementLines) {
    if (!isCurrent(l.ejercicio, l.periodo) || !l.matchedMovementId) continue;
    matchedInCurrentLineMovIds.add(l.matchedMovementId);
    for (const mid of n1MovsByLineId.get(l.id) ?? []) matchedInCurrentLineMovIds.add(mid);
  }

  const bookMovements: BankReconciliationResponse['bookMovements'] = [];
  for (const b of bookRows) {
    const inCurrent = isCurrent(Number(b.ejercicio), Number(b.periodo));
    const isMatched = matchedMovementIds.has(b.movement_id);
    if (!inCurrent && isMatched && !matchedInCurrentLineMovIds.has(b.movement_id)) continue;
    bookMovements.push({
      movementId: b.movement_id,
      polizaId: b.poliza_id,
      polizaFolio: b.poliza_folio,
      polizaEjercicio: Number(b.ejercicio),
      polizaPeriodo: Number(b.periodo),
      fecha: b.fecha,
      referencia: b.referencia,
      concepto: b.concepto,
      cargoContable: Number(b.cargo),
      abonoContable: Number(b.abono),
      isMatched
    });
  }
  return { statementLines, bookMovements };
}
