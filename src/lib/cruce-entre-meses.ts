import { focusedMatch, validBankView, type BankTarget } from './consulta-bancaria';
import type { BankDocument } from './librecarga/recepcion-bancaria';
import type { BankReconciliationResponse } from '../shared/types';
import { fetchVerifiedMovementsForCompany } from './supabase/supabase-bank-validation';
import { checkBankMovementSignCompatibility } from '../shared/engine/bank-reconciliation-validation.engine';
import { parseCalendarDate } from '../shared/date-utils';
import { apiClient } from './api-client';

// El segundo corte solo valida el vínculo. Nunca sustituye la cédula del mes de origen.
export async function cruceDeEstado(t: BankTarget, doc: BankDocument, data: BankReconciliationResponse,
  signal: AbortSignal) {
  const pair = t.cruce;
  if (t.line) {
    const lines = data.statementLines.filter(l => l.id === t.line && l.companyId === t.company && l.accountId === t.account &&
      l.ejercicio === t.year && l.periodo === t.month && l.fecha.slice(0,10) >= doc.from && l.fecha.slice(0,10) <= doc.to);
    return lines.length === 1 ? { ...data, statementLines: lines, bookMovements: [] } : null;
  }
  if (!pair) return data;
  const lines = data.statementLines.filter(l => l.id === pair.line);
  const line = lines[0];
  if (!line || lines.length !== 1 || line.matchedMovementId !== pair.movement ||
      line.companyId !== t.company || line.accountId !== t.account || line.ejercicio !== t.year || line.periodo !== t.month ||
      line.fecha.slice(0,10) < doc.from || line.fecha.slice(0,10) > doc.to) return null;
  return cruceDeAuxiliar(t, data, signal);
}

// Solo usa el auxiliar local y las partidas accesibles a esta sesión. No consulta acuses ni archivos.
export async function cruceDeAuxiliar(t: BankTarget, data: BankReconciliationResponse, signal: AbortSignal) {
  const { cruce: pair } = t;
  if (!pair) return null;
  const lines = data.statementLines.filter(row => row.id === pair.line || row.matchedMovementId === pair.movement);
  const line = lines[0];
  if (lines.length !== 1 || line?.id !== pair.line || line.matchedMovementId !== pair.movement) return null;
  if (data.bookMovements.some(b => b.movementId === pair.movement)) return focusedMatch(data, pair);
  if (data.account.currency !== 'MXN') return null;
  try {
    const mov = (await fetchVerifiedMovementsForCompany(t.company, [pair.movement])).get(pair.movement);
    signal.throwIfAborted();
    if (!mov || mov.id !== pair.movement || mov.accountId !== t.account || !mov.ejercicio || !mov.periodo || mov.periodo < 1 || mov.periodo > 12 ||
        mov.ejercicio * 12 + mov.periodo <= t.year * 12 + t.month) return null;
    const later = await apiClient.getBankReconciliation(t.company, t.account, mov.ejercicio, mov.periodo);
    signal.throwIfAborted();
    const sourceAccount = { accountCode: data.account.code, currency: data.account.currency };
    if (!validBankView({ ...t, year: mov.ejercicio, month: mov.periodo }, sourceAccount, later) ||
        later.account.bankSourceId !== data.account.bankSourceId ||
        later.statementLines.filter(l => l.id === pair.line || l.matchedMovementId === pair.movement).length !== 1) return null;
    const result = focusedMatch(later, pair);
    const book = result?.bookMovements[0];
    const source = result?.statementLines[0];
    if (!source || !book || book.polizaId !== mov.polizaId || book.polizaPeriodo !== mov.periodo ||
        book.polizaEjercicio !== mov.ejercicio || source.companyId !== t.company || source.accountId !== t.account ||
        source.ejercicio !== t.year || source.periodo !== t.month || (source.currency && source.currency !== 'MXN') ||
        source.fecha !== line.fecha || source.cargoBanco !== line.cargoBanco || source.abonoBanco !== line.abonoBanco) return null;
    const day = book.fecha.slice(0, 10);
    const date = parseCalendarDate(day);
    const amounts = checkBankMovementSignCompatibility({ cargoBanco: line.cargoBanco, abonoBanco: line.abonoBanco,
      cargoContable: book.cargoContable, abonoContable: book.abonoContable });
    if (date.isoDate !== day || date.year !== mov.ejercicio || date.month !== mov.periodo ||
        book.cargoContable !== mov.cargo || book.abonoContable !== mov.abono || !amounts.compatible ||
        Math.abs(amounts.bankAmountCents - amounts.bookAmountCents) > 5) return null;
    return { ...data, statementLines: [{ ...line, matchedPolizaFolio: book.polizaFolio }], bookMovements: [book] };
  } catch {
    signal.throwIfAborted();
    return null;
  }
}
