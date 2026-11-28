import type { Account, AccountWithBalance, Poliza, PolizaType } from '../types';
import { isResultOfExerciseAccount, resolveAccumulatedEarningsAccount } from './financial-reports-helpers';
import { fromCents, toCents } from './invariants-and-math';

export interface AsambleaTraspasoMatch {
  polizaId: string;
  tipo: PolizaType;
  folio: number;
  fecha: string;
  periodo: number;
  concepto: string;
  amount: number;
  touchedAccounts: string[];
}

export interface AsambleaTraspasoDraft {
  companyId: string;
  tipo: PolizaType;
  fecha: string;
  periodo: number;
  concepto: string;
  movements: Array<{
    accountId: string;
    accountCode: string;
    accountName: string;
    referencia: string;
    concepto: string;
    cargo: number;
    abono: number;
    cfdiUuid: null;
  }>;
}

export interface AsambleaTraspasoAnalysis {
  ejercicio: number;
  isJanuary: boolean;
  isAsambleaWindow: boolean;
  sourceAccount: Account | null;
  targetAccount: Account | null;
  reservaLegalAccount: Account | null;
  applyReservaLegal5Pct: boolean;
  reservaLegalAmount: number;
  acumuladosAmount: number;
  saldo305: number;
  direction: 'UTILIDAD' | 'PERDIDA' | 'CERO';
  hasExistingManualPoliza: boolean;
  matchingPolizas: AsambleaTraspasoMatch[];
  canGenerate: boolean;
  blockReason: string | null;
  suggestedDraft: AsambleaTraspasoDraft | null;
}

function isAccumulatedEarningsTarget(acc: Pick<Account, 'code' | 'satGroupCode'>): boolean {
  return (
    acc.code.startsWith('301-02') ||
    acc.satGroupCode === '304.01' ||
    acc.satGroupCode.startsWith('304')
  );
}

function getAccountRawBalance(acc: Account | AccountWithBalance): number {
  return 'finalBalance' in acc && typeof acc.finalBalance === 'number'
    ? acc.finalBalance
    : acc.initialBalance;
}

function resolveAsambleaSourceAccount(
  accounts: ReadonlyArray<Account | AccountWithBalance>
): Account | null {
  const acc30501 = accounts.find((a) => a.code === '305-01-001' && a.isAffectable) ?? null;
  if (acc30501 && toCents(getAccountRawBalance(acc30501)) !== 0) return acc30501;

  const acc30502 =
    accounts.find(
      (a) => (a.code === '305-02-001' || a.satGroupCode === '305.02') && a.isAffectable
    ) ?? null;
  if (acc30502 && toCents(getAccountRawBalance(acc30502)) !== 0) return acc30502;

  const nonZero305 =
    accounts.find(
      (a) => isResultOfExerciseAccount(a) && a.isAffectable && toCents(getAccountRawBalance(a)) !== 0
    ) ?? null;
  return (
    nonZero305 ??
    acc30501 ??
    acc30502 ??
    accounts.find((a) => isResultOfExerciseAccount(a) && a.isAffectable) ??
    null
  );
}

/**
 * Analiza si procede el Traspaso de Resultados del Ejercicio (305-01-001 / 305-02-001 -> 301-02-001
 * y opcionalmente 5% a Reserva Legal 303-01-001) en Enero–Abril (Art. 181 y Art. 20 LGSM),
 * detectando pólizas manuales existentes para evitar doble conteo.
 */
export function analyzeAsambleaTraspaso(params: {
  companyId: string;
  ejercicio: number;
  periodo: number;
  accounts: ReadonlyArray<Account | AccountWithBalance>;
  polizasInYear: ReadonlyArray<Poliza>;
  applyReservaLegal5Pct?: boolean;
}): AsambleaTraspasoAnalysis {
  const { companyId, ejercicio, periodo, accounts, polizasInYear } = params;
  const isJanuary = periodo === 1;
  const isAsambleaWindow = periodo >= 1 && periodo <= 4;

  const accById = new Map(accounts.map((a) => [a.id, a]));
  const sourceAccount = resolveAsambleaSourceAccount(accounts);

  let targetAccount: Account | null = null;
  try {
    const resolved = resolveAccumulatedEarningsAccount(accounts);
    if (resolved && resolved.id !== sourceAccount?.id) {
      targetAccount = resolved;
    }
  } catch {
    targetAccount = null;
  }

  const rawReserva =
    accounts.find((a) => a.code === '303-01-001' && a.isAffectable) ??
    accounts.find((a) => a.satGroupCode === '303.01' && a.isAffectable) ??
    null;
  const reservaLegalAccount =
    rawReserva && rawReserva.id !== sourceAccount?.id && rawReserva.id !== targetAccount?.id
      ? rawReserva
      : null;

  let saldo305Cents = 0;
  if (sourceAccount) {
    saldo305Cents =
      (sourceAccount.nature === 'ACREEDORA' ? 1 : -1) * toCents(getAccountRawBalance(sourceAccount));
  }

  const matchingPolizas: AsambleaTraspasoMatch[] = [];
  for (const pol of polizasInYear) {
    if (pol.ejercicio !== ejercicio) continue;
    if (String(pol.origin || '') === 'CIERRE_ANUAL') continue;

    const touched = new Set<string>();
    let touches305 = false;
    let maxTouchCents = 0;
    for (const mov of pol.movements) {
      const acc = accById.get(mov.accountId);
      const code = acc?.code ?? mov.accountCode;
      const sat = acc?.satGroupCode ?? '';
      const is305 = code.startsWith('305') || sat.startsWith('305');
      const is304 = isAccumulatedEarningsTarget({ code, satGroupCode: sat });
      if (is305) {
        touches305 = true;
        touched.add(code);
        maxTouchCents = Math.max(maxTouchCents, toCents(mov.cargo), toCents(mov.abono));
      } else if (is304) {
        touched.add(code);
      }
    }
    if (touches305) {
      matchingPolizas.push({
        polizaId: pol.id,
        tipo: pol.tipo,
        folio: pol.folio,
        fecha: pol.fecha,
        periodo: pol.periodo,
        concepto: pol.concepto,
        amount: fromCents(maxTouchCents),
        touchedAccounts: Array.from(touched)
      });
    }
  }

  const hasExistingManualPoliza = matchingPolizas.length > 0;
  const saldo305 = fromCents(saldo305Cents);
  const direction: AsambleaTraspasoAnalysis['direction'] =
    saldo305Cents > 0 ? 'UTILIDAD' : saldo305Cents < 0 ? 'PERDIDA' : 'CERO';
  const applyReservaLegal5Pct = Boolean(
    params.applyReservaLegal5Pct && direction === 'UTILIDAD' && reservaLegalAccount
  );
  const reservaCents = applyReservaLegal5Pct ? Math.round(saldo305Cents * 0.05) : 0;
  const acumuladosCents =
    saldo305Cents > 0 ? saldo305Cents - reservaCents : Math.abs(saldo305Cents);

  let blockReason: string | null = null;
  if (!sourceAccount || !targetAccount) {
    blockReason = 'Faltan las cuentas 305-01-001 (Resultado del Ejercicio) o 301-02-001 (Resultados Acumulados) en el catálogo.';
  } else if (hasExistingManualPoliza) {
    blockReason = `Se detectó al menos una póliza manual sobre ${sourceAccount.code} en este ejercicio. Verifica para evitar doble traspaso.`;
  } else if (saldo305Cents === 0) {
    blockReason = `La cuenta ${sourceAccount.code} tiene saldo $0.00; no hay resultado pendiente por traspasar.`;
  }

  let suggestedDraft: AsambleaTraspasoDraft | null = null;
  if (sourceAccount && targetAccount && saldo305Cents !== 0) {
    const absAmount = fromCents(Math.abs(saldo305Cents));
    const isUtilidad = saldo305Cents > 0;
    const prevYear = ejercicio - 1;
    const draftPeriodo = isAsambleaWindow ? periodo : 1;
    const draftFecha = `${ejercicio}-${String(draftPeriodo).padStart(2, '0')}-01`;
    const concepto = `Traspaso de ${isUtilidad ? 'Utilidad' : 'Pérdida'} del Ejercicio ${prevYear} por Acuerdo de Asamblea`;
    const referencia = `ASAM-${ejercicio}`;
    const movements: AsambleaTraspasoDraft['movements'] = [
      {
        accountId: sourceAccount.id,
        accountCode: sourceAccount.code,
        accountName: sourceAccount.name,
        referencia,
        concepto,
        cargo: isUtilidad ? absAmount : 0,
        abono: isUtilidad ? 0 : absAmount,
        cfdiUuid: null
      }
    ];

    if (isUtilidad && applyReservaLegal5Pct && reservaLegalAccount && reservaCents > 0) {
      if (acumuladosCents > 0) {
        movements.push({
          accountId: targetAccount.id,
          accountCode: targetAccount.code,
          accountName: targetAccount.name,
          referencia,
          concepto,
          cargo: 0,
          abono: fromCents(acumuladosCents),
          cfdiUuid: null
        });
      }
      movements.push({
        accountId: reservaLegalAccount.id,
        accountCode: reservaLegalAccount.code,
        accountName: reservaLegalAccount.name,
        referencia,
        concepto: `Separación 5% a Reserva Legal (Art. 20 LGSM) ${prevYear}`,
        cargo: 0,
        abono: fromCents(reservaCents),
        cfdiUuid: null
      });
    } else {
      movements.push({
        accountId: targetAccount.id,
        accountCode: targetAccount.code,
        accountName: targetAccount.name,
        referencia,
        concepto,
        cargo: isUtilidad ? 0 : absAmount,
        abono: isUtilidad ? absAmount : 0,
        cfdiUuid: null
      });
    }

    suggestedDraft = {
      companyId,
      tipo: 'DIARIO',
      fecha: draftFecha,
      periodo: draftPeriodo,
      concepto,
      movements
    };
  }

  return {
    ejercicio,
    isJanuary,
    isAsambleaWindow,
    sourceAccount,
    targetAccount,
    reservaLegalAccount,
    applyReservaLegal5Pct,
    reservaLegalAmount: fromCents(reservaCents),
    acumuladosAmount: fromCents(acumuladosCents),
    saldo305,
    direction,
    hasExistingManualPoliza,
    matchingPolizas,
    canGenerate: Boolean(isAsambleaWindow && !hasExistingManualPoliza && saldo305Cents !== 0 && suggestedDraft),
    blockReason,
    suggestedDraft
  };
}
