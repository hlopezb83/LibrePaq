import { toDayNumber } from './bank-n1-matcher';
import type { BankReconciliationResponse, BankStatementLine, ReconciliationFormulaData } from '../types';
import { fromCents, toCents } from './invariants-and-math';
import { bankLineIsCovered, bankLinePendingAmounts } from './bank-reconciliation-validation.engine';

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
  const bDay = toDayNumber(bLine.fecha);
  const mDay = toDayNumber(bm.fecha);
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
  const unmatchedBank = statementLines.filter((s) => !s.matchedMovementId && s.usdApplied === undefined);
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
type PendingAmounts = Omit<ReconciliationFormulaData, 'saldoConciliadoEstimado'>;

export interface ReconciliationBalances extends PendingAmounts {
  saldoEstadoCuenta: number;
  saldoConciliadoBanco: number;
  saldoFinalLibros: number;
  saldoConciliadoLibros: number;
  diferenciaCuadre: number;
}

// El expediente redondea por partida. La cédula conserva la precisión hasta sumar cada grupo.
export function pendingReconciliation(recon: BankReconciliationResponse, amount = (value: number) => value) {
  const pendingBank = recon.statementLines.filter(line => !bankLineIsCovered(line));
  const pendingBooks = recon.bookMovements.filter(movement => !movement.isMatched);
  const totals = {
    cargosBancoNoRegistrados: pendingBank.reduce((s, l) => s + amount(bankLinePendingAmounts(l).cargo), 0),
    depositosBancoNoRegistrados: pendingBank.reduce((s, l) => s + amount(bankLinePendingAmounts(l).abono), 0),
    cargosContablesEnTransito: pendingBooks.reduce((s, m) => s + amount(m.cargoContable), 0),
    abonosContablesEnTransito: pendingBooks.reduce((s, m) => s + amount(m.abonoContable), 0)
  };
  return { pendingBank, pendingBooks, totals };
}

export function reconciliationBalances(bankCents: number, bookCents: number, cents: PendingAmounts) {
  const bank = bankCents + cents.cargosContablesEnTransito - cents.abonosContablesEnTransito;
  const books = bookCents + cents.depositosBancoNoRegistrados - cents.cargosBancoNoRegistrados;
  const diffCents = bank - books;
  const balances: ReconciliationBalances = {
    saldoEstadoCuenta: fromCents(bankCents),
    cargosContablesEnTransito: fromCents(cents.cargosContablesEnTransito),
    abonosContablesEnTransito: fromCents(cents.abonosContablesEnTransito),
    saldoConciliadoBanco: fromCents(bank),
    saldoFinalLibros: fromCents(bookCents),
    depositosBancoNoRegistrados: fromCents(cents.depositosBancoNoRegistrados),
    cargosBancoNoRegistrados: fromCents(cents.cargosBancoNoRegistrados),
    saldoConciliadoLibros: fromCents(books),
    diferenciaCuadre: fromCents(diffCents)
  };
  return { balances, diffCents };
}
