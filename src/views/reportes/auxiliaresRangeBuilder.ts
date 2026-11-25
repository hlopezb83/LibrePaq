import { fromCents, toCents } from '../../shared/accounting-engine';
import type { AccountWithBalance, Poliza } from '../../shared/types';

export interface AuxiliarAccountBlock {
  account: AccountWithBalance;
  initialBalance: number;
  totalCharges: number;
  totalCredits: number;
  finalBalance: number;
  entries: Array<{
    movementId: string;
    polizaId: string;
    fecha: string;
    periodo: number;
    tipoPoliza: string;
    folioPoliza: number;
    referencia: string;
    concepto: string;
    cfdiUuid: string | null;
    cargo: number;
    abono: number;
    runningBalance: number;
  }>;
}

export function formatAuxiliarDateRangeSuffix(dateFrom?: string, dateTo?: string): string {
  const from = dateFrom?.trim() || '';
  const to = dateTo?.trim() || '';
  if (!from && !to) return '';
  return ` · Rango: ${from || 'inicio'} a ${to || 'cierre'}`;
}

export function buildAuxiliarAccountBlocks(params: {
  accountsStart: readonly AccountWithBalance[];
  polizas: readonly Poliza[];
  codeFrom: string;
  codeTo: string;
  onlyWithActivity: boolean;
  dateFrom?: string;
  dateTo?: string;
}): AuxiliarAccountBlock[] {
  const { accountsStart, polizas, codeFrom, codeTo, onlyWithActivity, dateFrom, dateTo } = params;
  const minCode = codeFrom <= codeTo ? codeFrom : codeTo;
  const maxCode = codeFrom <= codeTo ? codeTo : codeFrom;
  const cleanFrom = dateFrom?.trim() || '';
  const cleanTo = dateTo?.trim() || '';

  const targetAccounts = accountsStart
    .filter((a) => a.isAffectable && a.code >= minCode && a.code <= maxCode)
    .sort((a, b) => a.code.localeCompare(b.code));
  const natureByCode = new Map(targetAccounts.map((a) => [a.code, a.nature]));

  const preRangeDeltaCentsByCode = new Map<string, number>();
  const movsByCode = new Map<string, AuxiliarAccountBlock['entries']>();

  for (const pol of polizas) {
    const f = pol.fecha.slice(0, 10);
    if (cleanFrom && f < cleanFrom) {
      for (const m of pol.movements) {
        const nature = natureByCode.get(m.accountCode);
        if (!nature) continue;
        const cCents = toCents(m.cargo);
        const aCents = toCents(m.abono);
        const delta = nature === 'DEUDORA' ? cCents - aCents : aCents - cCents;
        preRangeDeltaCentsByCode.set(m.accountCode, (preRangeDeltaCentsByCode.get(m.accountCode) ?? 0) + delta);
      }
      continue;
    }
    if (cleanTo && f > cleanTo) continue;

    for (const m of pol.movements) {
      const list = movsByCode.get(m.accountCode) ?? [];
      list.push({
        movementId: m.id,
        polizaId: pol.id,
        fecha: pol.fecha,
        periodo: pol.periodo,
        tipoPoliza: pol.tipo,
        folioPoliza: pol.folio,
        referencia: m.referencia || '',
        concepto: m.concepto || pol.concepto,
        cfdiUuid: m.cfdiUuid ?? pol.cfdiUuid ?? null,
        cargo: m.cargo,
        abono: m.abono,
        runningBalance: 0
      });
      movsByCode.set(m.accountCode, list);
    }
  }

  const blocks: AuxiliarAccountBlock[] = [];
  for (const acc of targetAccounts) {
    const rawEntries = movsByCode.get(acc.code) ?? [];
    const adjustedInitCents = toCents(acc.initialBalanceComputed) + (preRangeDeltaCentsByCode.get(acc.code) ?? 0);
    const adjustedInitialBalance = fromCents(adjustedInitCents);
    if (onlyWithActivity && rawEntries.length === 0 && Math.abs(adjustedInitialBalance) < 0.01) {
      continue;
    }
    let runningCents = adjustedInitCents;
    let chgCents = 0;
    let credCents = 0;
    const entries = rawEntries.map((e) => {
      const cCents = toCents(e.cargo);
      const aCents = toCents(e.abono);
      chgCents += cCents;
      credCents += aCents;
      runningCents += acc.nature === 'DEUDORA' ? cCents - aCents : aCents - cCents;
      return { ...e, runningBalance: fromCents(runningCents) };
    });
    blocks.push({
      account: acc,
      initialBalance: adjustedInitialBalance,
      totalCharges: fromCents(chgCents),
      totalCredits: fromCents(credCents),
      finalBalance: fromCents(runningCents),
      entries
    });
  }
  return blocks;
}
