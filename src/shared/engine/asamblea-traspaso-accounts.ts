import type { Account, AccountWithBalance, PolizaType } from '../types';
import { isResultOfExerciseAccount } from './financial-reports-helpers';
import { toCents } from './invariants-and-math';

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

export function isAccumulatedEarningsTarget(acc: Pick<Account, 'code' | 'satGroupCode'>): boolean {
  return (
    acc.code.startsWith('301-02') ||
    acc.satGroupCode === '304.01' ||
    acc.satGroupCode.startsWith('304')
  );
}

export function getAccountRawBalance(acc: Account | AccountWithBalance): number {
  return 'finalBalance' in acc && typeof acc.finalBalance === 'number'
    ? acc.finalBalance
    : acc.initialBalance;
}

export function resolveAsambleaSourceAccount(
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
