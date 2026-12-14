import { useMemo } from 'react';
import { toCents } from '../../shared/accounting-engine';
import type { AccountWithBalance } from '../../shared/types';
import { type BalanzaLevelScope } from './BalanzaToolbar';

const isZeroRow = (r: AccountWithBalance) =>
  Math.abs(r.initialBalanceComputed) < 0.01 &&
  Math.abs(r.periodCharges) < 0.01 &&
  Math.abs(r.periodCredits) < 0.01 &&
  Math.abs(r.finalBalance) < 0.01;

export function useTotalesBalanza(
  activeTrialBalance: AccountWithBalance[], levelScope: BalanzaLevelScope,
  hideZeroBalances: boolean, balanzaSearch: string
) {
  const { zeroCount, trialDiff } = useMemo(() => {
    let zeros = 0;
    let initDeudorCents = 0;
    let initAcreedorCents = 0;
    let cargosCents = 0;
    let abonosCents = 0;
    let finalDeudorCents = 0;
    let finalAcreedorCents = 0;

    const codes = new Set(activeTrialBalance.map((a) => a.code));
    for (const r of activeTrialBalance) {
      if (isZeroRow(r)) zeros += 1;
      if (!r.parentCode || !codes.has(r.parentCode)) {
        cargosCents += toCents(r.periodCharges);
        abonosCents += toCents(r.periodCredits);
        if (r.nature === 'DEUDORA') {
          initDeudorCents += toCents(r.initialBalanceComputed);
          finalDeudorCents += toCents(r.finalBalance);
        } else {
          initAcreedorCents += toCents(r.initialBalanceComputed);
          finalAcreedorCents += toCents(r.finalBalance);
        }
      }
    }
    const maxDiffCents = Math.max(
      Math.abs(initDeudorCents - initAcreedorCents),
      Math.abs(cargosCents - abonosCents),
      Math.abs(finalDeudorCents - finalAcreedorCents)
    );
    return { zeroCount: zeros, trialDiff: maxDiffCents / 100 };
  }, [activeTrialBalance]);
  const isTrialBalanced = trialDiff < 0.01;

  const balanzaRows = useMemo(() => {
    const q = balanzaSearch.trim().toLowerCase();
    return activeTrialBalance.filter((r) => {
      if (levelScope === 'MAYOR' && r.level !== 1) return false;
      if (levelScope === 'SUBCUENTAS' && r.level > 2) return false;
      if (levelScope === 'AFECTABLES' && !r.isAffectable) return false;
      if (hideZeroBalances && isZeroRow(r)) return false;
      if (q && !r.code.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q) && !r.satGroupCode.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [activeTrialBalance, levelScope, hideZeroBalances, balanzaSearch]);

  const { filteredBalanzaTotals, rootRowsCount } = useMemo(() => {
    const visibleCodes = new Set(balanzaRows.map((r) => r.code));
    const rootRows = balanzaRows.filter((r) => !r.parentCode || !visibleCodes.has(r.parentCode));
    const totals = rootRows.reduce(
      (acc, r) => {
        if (r.nature === 'DEUDORA') {
          acc.initialDeudor += r.initialBalanceComputed;
          acc.finalDeudor += r.finalBalance;
        } else {
          acc.initialAcreedor += r.initialBalanceComputed;
          acc.finalAcreedor += r.finalBalance;
        }
        acc.cargos += r.periodCharges;
        acc.abonos += r.periodCredits;
        return acc;
      },
      { initialDeudor: 0, initialAcreedor: 0, cargos: 0, abonos: 0, finalDeudor: 0, finalAcreedor: 0 }
    );
    return { filteredBalanzaTotals: totals, rootRowsCount: rootRows.length };
  }, [balanzaRows]);
  return { zeroCount, trialDiff, isTrialBalanced, balanzaRows, filteredBalanzaTotals, rootRowsCount };
}
