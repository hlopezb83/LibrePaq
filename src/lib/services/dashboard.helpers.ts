import { computeTrialBalanceTotals } from '../../shared/engine/financial-reports-rollup';
import { toCents, fromCents } from '../../shared/engine/invariants-and-math';
import { checkRfc69BStatus } from '../../shared/sat-69b';
import type {
  AccountWithBalance,
  BankReconciliationResponse,
  CfdiDocument,
  DashboardTrialBalanceSummary,
  ThirdPartyRecord
} from '../../shared/types';

const LEDGER_CODE_REGEX = /(?:^|_)(\d{3}\.\d{2}|\d{3}-\d{2}-\d{3}|\d{3}-\d{2}|\d{3})(?:$|\b)/;

/**
 * Extrae el código contable SAT desde un ID compuesto (ej. `comp_123_400-00-000` o `105-01-001`)
 * y resuelve el ID real de la cuenta buscando primero coincidencia exacta antes del fallback por prefijo y `satGroupCode`.
 */
export function resolveLedgerAccountId(
  codeOrId: string,
  accounts: ReadonlyArray<{ id: string; code: string; satGroupCode?: string | null; isAffectable?: boolean }>
): string {
  const codeMatch = codeOrId.match(LEDGER_CODE_REGEX);
  if (codeMatch && codeMatch[1]) {
    const targetCode = codeMatch[1];
    const exactMatch = accounts.find((a) => a.code === targetCode);
    if (exactMatch) return exactMatch.id;

    const codePrefixMatch = accounts.find((a) => a.code.startsWith(targetCode));
    if (codePrefixMatch) return codePrefixMatch.id;

    const satSubgroup = targetCode.includes('.')
      ? targetCode
      : /^\d{3}-\d{2}/.test(targetCode)
        ? targetCode.slice(0, 6).replace('-', '.')
        : null;
    const satPrefix3 = targetCode.slice(0, 3);
    const preferAffectable = (pred: (a: { satGroupCode?: string | null }) => boolean) =>
      accounts.find((a) => a.isAffectable !== false && pred(a)) ?? accounts.find(pred);

    if (satSubgroup && !satSubgroup.endsWith('.00')) {
      const satSubMatch = preferAffectable((a) => (a.satGroupCode || '').trim().startsWith(satSubgroup));
      if (satSubMatch) return satSubMatch.id;
    }

    const prefix3Match = accounts.find((a) => a.code.startsWith(satPrefix3));
    if (prefix3Match) return prefix3Match.id;

    const satPrefixMatch = preferAffectable((a) => (a.satGroupCode || '').trim().startsWith(satPrefix3));
    if (satPrefixMatch) return satPrefixMatch.id;
  }
  return codeOrId;
}

/**
 * Valida los 3 pares de partida doble (Saldo Inicial Deudor/Acreedor, Cargos/Abonos del periodo y Saldo Final Deudor/Acreedor)
 * sobre cuentas raíz de la balanza sin doble conteo de subcuentas.
 */
export function computeDashboardTrialBalanceSummary(
  accounts: ReadonlyArray<AccountWithBalance>
): DashboardTrialBalanceSummary {
  const totals = computeTrialBalanceTotals(accounts);
  const initDiffCents = Math.abs(toCents(totals.initialDeudor) - toCents(totals.initialAcreedor));
  const periodDiffCents = Math.abs(toCents(totals.totalCargos) - toCents(totals.totalAbonos));
  const finalDiffCents = Math.abs(toCents(totals.finalDeudor) - toCents(totals.finalAcreedor));
  const maxDiffCents = Math.max(initDiffCents, periodDiffCents, finalDiffCents);
  return {
    isBalanced: maxDiffCents === 0,
    totalCargos: totals.totalCargos,
    totalAbonos: totals.totalAbonos,
    difference: fromCents(maxDiffCents)
  };
}

export interface EfosDashboardSummary {
  efosCount: number;
  definitivosCount: number;
  presuntosCount: number;
  totalThirdParties: number;
}

/**
 * Resume el estatus Art. 69-B CFF combinando el padrón de terceros de la empresa
 * y los CFDIs pendientes del periodo sin requerir cambios en el backend.
 */
export function computeEfosDashboardSummary(
  thirdParties: ReadonlyArray<ThirdPartyRecord>,
  pendingCfdis: ReadonlyArray<CfdiDocument>
): EfosDashboardSummary {
  const flaggedRfcs = new Map<string, 'DEFINITIVO_EFOS' | 'PRESUNTO_EFOS'>();

  for (const tp of thirdParties) {
    const normalizedRfc = (tp.rfc || '').trim().toUpperCase();
    if (!normalizedRfc) continue;
    if (tp.estatus69B === 'DEFINITIVO_EFOS' || tp.estatus69B === 'PRESUNTO_EFOS') {
      flaggedRfcs.set(normalizedRfc, tp.estatus69B);
      continue;
    }
    const localCheck = checkRfc69BStatus(normalizedRfc);
    if (localCheck.isEfos && (localCheck.status === 'DEFINITIVO_EFOS' || localCheck.status === 'PRESUNTO_EFOS')) {
      flaggedRfcs.set(normalizedRfc, localCheck.status);
    }
  }

  for (const cfdi of pendingCfdis) {
    const targetRfc = (cfdi.direction === 'EMITIDO' ? cfdi.receptorRfc : cfdi.emisorRfc || '')
      .trim()
      .toUpperCase();
    if (!targetRfc || flaggedRfcs.has(targetRfc)) continue;
    const localCheck = checkRfc69BStatus(targetRfc);
    if (localCheck.isEfos && (localCheck.status === 'DEFINITIVO_EFOS' || localCheck.status === 'PRESUNTO_EFOS')) {
      flaggedRfcs.set(targetRfc, localCheck.status);
    }
  }

  let definitivosCount = 0;
  let presuntosCount = 0;
  for (const status of flaggedRfcs.values()) {
    if (status === 'DEFINITIVO_EFOS') definitivosCount++;
    else presuntosCount++;
  }

  return {
    efosCount: flaggedRfcs.size,
    definitivosCount,
    presuntosCount,
    totalThirdParties: thirdParties.length
  };
}

/**
 * Consolida conciliaciones bancarias de múltiples cuentas 102* para auditoría en Tablero.
 */
export function aggregateBankReconciliations(
  recs: ReadonlyArray<BankReconciliationResponse>
): BankReconciliationResponse | undefined {
  if (recs.length === 0) return undefined;
  if (recs.length === 1) return recs[0];
  const first = recs[0]!;
  const allClosed = recs.every((r) => r.summary.saldoBancoCierre != null);
  return {
    account: first.account,
    ejercicio: first.ejercicio,
    periodo: first.periodo,
    statementLines: recs.flatMap((r) => r.statementLines),
    bookMovements: recs.flatMap((r) => r.bookMovements),
    summary: {
      saldoInicialLibros: fromCents(recs.reduce((s, r) => s + toCents(r.summary.saldoInicialLibros), 0)),
      saldoFinalLibros: fromCents(recs.reduce((s, r) => s + toCents(r.summary.saldoFinalLibros), 0)),
      totalDepositosBanco: fromCents(recs.reduce((s, r) => s + toCents(r.summary.totalDepositosBanco), 0)),
      totalRetirosBanco: fromCents(recs.reduce((s, r) => s + toCents(r.summary.totalRetirosBanco), 0)),
      movimientosConciliados: recs.reduce((s, r) => s + r.summary.movimientosConciliados, 0),
      movimientosPendientesBanco: recs.reduce((s, r) => s + r.summary.movimientosPendientesBanco, 0),
      movimientosPendientesLibros: recs.reduce((s, r) => s + r.summary.movimientosPendientesLibros, 0),
      saldoBancoCierre: allClosed
        ? fromCents(recs.reduce((s, r) => s + toCents(r.summary.saldoBancoCierre ?? 0), 0))
        : null
    }
  };
}
