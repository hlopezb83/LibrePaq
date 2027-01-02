import type { BankReconciliationResponse, BankStatementLine, Poliza } from '../types';
import { isOnOrBeforeCutoff } from './bank-line-dedup';
import { fromCents, toCents } from './invariants-and-math';
export { validateBankLineAmounts, deduplicateBankLinesByOccurrence } from './bank-statement-import';

export function checkBankMovementSignCompatibility(params: {
  cargoBanco: number;
  abonoBanco: number;
  cargoContable: number;
  abonoContable: number;
}): {
  compatible: boolean;
  direction: 'DEPOSIT' | 'WITHDRAWAL' | null;
  bankAmountCents: number;
  bookAmountCents: number;
} {
  const bankCargoCents = toCents(params.cargoBanco);
  const bankAbonoCents = toCents(params.abonoBanco);
  const bookCargoCents = toCents(params.cargoContable);
  const bookAbonoCents = toCents(params.abonoContable);

  if (bankAbonoCents > 0 && bankCargoCents === 0) {
    return {
      compatible: bookCargoCents > 0 && bookAbonoCents === 0,
      direction: 'DEPOSIT',
      bankAmountCents: bankAbonoCents,
      bookAmountCents: bookCargoCents
    };
  }
  if (bankCargoCents > 0 && bankAbonoCents === 0) {
    return {
      compatible: bookAbonoCents > 0 && bookCargoCents === 0,
      direction: 'WITHDRAWAL',
      bankAmountCents: bankCargoCents,
      bookAmountCents: bookAbonoCents
    };
  }
  return { compatible: false, direction: null, bankAmountCents: 0, bookAmountCents: 0 };
}

export function validateBankNmMatchGroup(params: {
  lines: ReadonlyArray<{ id: string; accountId: string; cargoBanco: number; abonoBanco: number; matchedMovementId?: string | null; ejercicio: number; periodo: number }>;
  movements: ReadonlyArray<{ movementId: string; polizaId: string; accountId: string; cargo: number; abono: number; isMatched?: boolean }>;
  accountId: string;
  toleranceCents?: number;
}): { ok: boolean; direction?: 'DEPOSIT' | 'WITHDRAWAL'; totalBankCents: number; totalMovCents: number; reason?: string } {
  const { lines, movements, accountId, toleranceCents = 5 } = params;
  if (lines.length === 0 || movements.length === 0 || (lines.length < 2 && movements.length < 2)) {
    return { ok: false, totalBankCents: 0, totalMovCents: 0, reason: 'Se requieren al menos 2 líneas o 2 movimientos.' };
  }
  let direction: 'DEPOSIT' | 'WITHDRAWAL' | undefined;
  let totalBankCents = 0;
  for (const line of lines) {
    if (line.accountId !== accountId || line.matchedMovementId) {
      return { ok: false, totalBankCents: 0, totalMovCents: 0, reason: 'Línea bancaria inválida o ya conciliada.' };
    }
    const sign = checkBankMovementSignCompatibility({
      cargoBanco: line.cargoBanco,
      abonoBanco: line.abonoBanco,
      cargoContable: line.abonoBanco > 0 ? 1 : 0,
      abonoContable: line.cargoBanco > 0 ? 1 : 0
    });
    if (!sign.direction || sign.bankAmountCents <= 0) {
      return { ok: false, totalBankCents: 0, totalMovCents: 0, reason: 'Importe bancario inválido.' };
    }
    if (direction && direction !== sign.direction) {
      return { ok: false, totalBankCents: 0, totalMovCents: 0, reason: 'Las líneas bancarias deben tener el mismo sentido (solo cargos o solo abonos).' };
    }
    direction = sign.direction;
    totalBankCents += sign.bankAmountCents;
  }

  let totalMovCents = 0;
  const refLine = lines[0]!;
  for (const mov of movements) {
    if (mov.accountId !== accountId || mov.isMatched) {
      return { ok: false, direction, totalBankCents, totalMovCents: 0, reason: 'Movimiento contable inválido o ya conciliado.' };
    }
    const signCheck = checkBankMovementSignCompatibility({
      cargoBanco: refLine.cargoBanco,
      abonoBanco: refLine.abonoBanco,
      cargoContable: mov.cargo,
      abonoContable: mov.abono
    });
    if (!signCheck.compatible || signCheck.bookAmountCents <= 0) {
      return { ok: false, direction, totalBankCents, totalMovCents: 0, reason: 'Signo contable incompatible con la línea bancaria.' };
    }
    totalMovCents += signCheck.bookAmountCents;
  }

  if (Math.abs(totalMovCents - totalBankCents) > toleranceCents) {
    return { ok: false, direction, totalBankCents, totalMovCents, reason: 'La diferencia excede la tolerancia de ±$0.05.' };
  }
  return { ok: true, direction, totalBankCents, totalMovCents };
}

export function bankLineIsCovered(line: BankStatementLine): boolean {
  return Boolean(line.matchedMovementId) || (line.usdApplied !== undefined
    && toCents(line.usdApplied) >= toCents(Math.max(line.cargoBanco, line.abonoBanco)));
}

export function bankLinePendingAmounts(line: BankStatementLine) {
  if (line.usdApplied === undefined) return { cargo: line.cargoBanco, abono: line.abonoBanco };
  const usd = toCents(line.usdApplied);
  return {
    cargo: fromCents(Math.max(0, toCents(line.cargoBanco) - usd)),
    abono: fromCents(Math.max(0, toCents(line.abonoBanco) - usd)),
  };
}

export function buildBankReconciliationViewRows(params: {
  allMappedLines: BankStatementLine[];
  allPolizas: Poliza[];
  n1MatchedIds: ReadonlySet<string>;
  n1MovsByLineId?: ReadonlyMap<string, string[]>;
  accountId: string;
  currentYear: number;
  currentPeriod: number;
}): {
  statementLines: BankStatementLine[];
  bookMovements: BankReconciliationResponse['bookMovements'];
} {
  const { allPolizas, n1MatchedIds, n1MovsByLineId, accountId, currentYear, currentPeriod } = params;
  // Corte histórico `<= (ejercicio, periodo)` para arrastrar partidas en tránsito no conciliadas.
  const allMappedLines = params.allMappedLines.filter((l) =>
    l.accountId === accountId && isOnOrBeforeCutoff(l.ejercicio, l.periodo, currentYear, currentPeriod)
  );
  const isCurrent = (y: number, p: number) => y === currentYear && p === currentPeriod;

  const matchedMovementIds = new Set<string>([
    ...allMappedLines.map((l) => l.matchedMovementId).filter((id): id is string => typeof id === 'string' && id.length > 0),
    ...n1MatchedIds
  ]);

  const polizasUpToPeriod = allPolizas.filter((p) =>
    isOnOrBeforeCutoff(p.ejercicio, p.periodo, currentYear, currentPeriod)
  );
  const currentPeriodMovIds = new Set<string>();
  const movementFolioMap = new Map<string, string>();
  for (const p of polizasUpToPeriod) {
    const pFolio = `${p.tipo} #${p.folio}`;
    const inCurrent = isCurrent(p.ejercicio, p.periodo);
    for (const m of p.movements) {
      if (m.accountId !== accountId) continue;
      movementFolioMap.set(m.id, pFolio);
      if (inCurrent) currentPeriodMovIds.add(m.id);
    }
  }

  const statementLines = allMappedLines.filter(
    (l) =>
      isCurrent(l.ejercicio, l.periodo) ||
      !bankLineIsCovered(l) ||
      (l.matchedMovementId !== null && currentPeriodMovIds.has(l.matchedMovementId)) ||
      (n1MovsByLineId?.get(l.id) ?? []).some((mid) => currentPeriodMovIds.has(mid))
  );
  const matchedInCurrentLineMovIds = new Set<string>();
  for (const l of statementLines) {
    if (!isCurrent(l.ejercicio, l.periodo)) continue;
    if (l.matchedMovementId) matchedInCurrentLineMovIds.add(l.matchedMovementId);
    for (const mid of n1MovsByLineId?.get(l.id) ?? []) matchedInCurrentLineMovIds.add(mid);
  }

  const bookMovements: BankReconciliationResponse['bookMovements'] = [];
  for (const p of polizasUpToPeriod) {
    const pFolio = `${p.tipo} #${p.folio}`;
    const inCurrent = isCurrent(p.ejercicio, p.periodo);
    for (const m of p.movements) {
      if (m.accountId !== accountId) continue;
      const isMatched = matchedMovementIds.has(m.id);
      if (!inCurrent && isMatched && !matchedInCurrentLineMovIds.has(m.id)) continue;
      bookMovements.push({
        movementId: m.id,
        polizaId: p.id,
        polizaFolio: pFolio,
        polizaEjercicio: p.ejercicio,
        polizaPeriodo: p.periodo,
        fecha: p.fecha,
        referencia: m.referencia || '',
        concepto: m.concepto || p.concepto,
        cargoContable: Number(m.cargo || 0),
        abonoContable: Number(m.abono || 0),
        isMatched
      });
    }
  }

  for (const line of statementLines) {
    if (line.matchedMovementId && !line.matchedPolizaFolio) {
      line.matchedPolizaFolio = movementFolioMap.get(line.matchedMovementId) ?? null;
    }
  }

  return { statementLines, bookMovements };
}
