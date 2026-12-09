import { parseCalendarDate } from '../date-utils';
import type { BankReconciliationResponse, BankStatementLine } from '../types';
import { toCents } from './invariants-and-math';

export { findManyToOneBankMatches } from './bank-n1-matcher';

export interface BankMatchPair {
  statementLineId: string;
  movementId: string;
}

function normalizeBankRef(raw: string | null | undefined): string {
  const clean = (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean || clean === 'MOVBANCO' || /^CSV\d+$/.test(clean) || clean.length < 3) return '';
  return clean;
}

function toDayIndex(fecha: string | null | undefined): number | null {
  if (!fecha || !/^\d{4}-\d{1,2}-\d{1,2}/.test(fecha.trim())) return null;
  const { year, month, day } = parseCalendarDate(fecha);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function computeMatchScore(
  bLine: BankStatementLine,
  bm: BankReconciliationResponse['bookMovements'][number]
): { refScore: number; dayDiff: number } {
  const bRef = normalizeBankRef(bLine.referencia);
  const mRef = normalizeBankRef(bm.referencia);
  let refScore = 0;
  if (bRef && mRef) {
    if (bRef === mRef) refScore = 3;
    else if (bRef.includes(mRef) || mRef.includes(bRef)) refScore = 2;
  }
  if (refScore === 0) {
    const bDesc = normalizeBankRef(bLine.descripcion);
    const mConc = normalizeBankRef(bm.concepto);
    if ((bRef && mConc.includes(bRef)) || (mRef && bDesc.includes(mRef))) refScore = 1;
  }
  const bDay = toDayIndex(bLine.fecha);
  const mDay = toDayIndex(bm.fecha);
  const dayDiff = bDay !== null && mDay !== null ? Math.abs(bDay - mDay) : 9999;
  return { refScore, dayDiff };
}

/**
 * Empareja automáticamente renglones bancarios no conciliados contra pólizas
 * contables en libros usando coincidencia exacta en centavos (Abono Banco ↔ Cargo Libros)
 * priorizando coincidencia de referencia y cercanía de fecha.
 */
export function findBankReconciliationMatches(
  statementLines: readonly BankStatementLine[],
  bookMovements: ReadonlyArray<BankReconciliationResponse['bookMovements'][number]>
): BankMatchPair[] {
  const unmatchedBank = statementLines.filter((s) => !s.matchedMovementId);
  const availableBooks = bookMovements.filter((b) => !b.isMatched);
  if (unmatchedBank.length === 0 || availableBooks.length === 0) return [];

  const booksByAmountKey = new Map<string, Array<{ bookIdx: number; bm: BankReconciliationResponse['bookMovements'][number] }>>();
  availableBooks.forEach((bm, bookIdx) => {
    const key = `${toCents(bm.cargoContable)}:${toCents(bm.abonoContable)}`;
    const bucket = booksByAmountKey.get(key) ?? [];
    bucket.push({ bookIdx, bm });
    booksByAmountKey.set(key, bucket);
  });

  const candidates: Array<{ bankIdx: number; bookIdx: number; refScore: number; dayDiff: number; statementLineId: string; movementId: string }> = [];
  unmatchedBank.forEach((bLine, bankIdx) => {
    const key = `${toCents(bLine.abonoBanco)}:${toCents(bLine.cargoBanco)}`;
    const bucket = booksByAmountKey.get(key);
    if (!bucket) return;
    for (const { bookIdx, bm } of bucket) {
      const { refScore, dayDiff } = computeMatchScore(bLine, bm);
      candidates.push({ bankIdx, bookIdx, refScore, dayDiff, statementLineId: bLine.id, movementId: bm.movementId });
    }
  });

  candidates.sort((a, b) => b.refScore - a.refScore || a.dayDiff - b.dayDiff || a.bankIdx - b.bankIdx || a.bookIdx - b.bookIdx);

  const usedBank = new Set<number>();
  const usedBook = new Set<number>();
  const pairs: BankMatchPair[] = [];
  for (const cand of candidates) {
    if (usedBank.has(cand.bankIdx) || usedBook.has(cand.bookIdx)) continue;
    usedBank.add(cand.bankIdx);
    usedBook.add(cand.bookIdx);
    pairs.push({ statementLineId: cand.statementLineId, movementId: cand.movementId });
  }
  return pairs;
}
