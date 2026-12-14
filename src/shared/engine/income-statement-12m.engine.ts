import type { Account, Company, Poliza } from '../types';
import { classifyPnlBucket } from './financial-reports-helpers';
import { fromCents, toCents } from './invariants-and-math';
import { MONTHS_12_SHORT, type IncomeStatement12ColBucket, type IncomeStatement12ColAccountRow, type IncomeStatement12ColSummaryLine, type IncomeStatement12ColData, BUCKET_META } from './income-statement-columns';
export { MONTHS_12_SHORT, type IncomeStatement12ColBucket, type IncomeStatement12ColAccountRow, type IncomeStatement12ColSummaryLine, type IncomeStatement12ColData } from './income-statement-columns';
export { buildIncomeStatement12ColCsv } from './income-statement-csv';

function resolveLeafAccountIds(accounts: readonly Account[]): Set<string> {
  const parentCodes = new Set(accounts.map((a) => a.parentCode).filter((p): p is string => Boolean(p)));
  const hasAffectable = accounts.some((a) => a.isAffectable);
  const leafIds = new Set<string>();
  for (const acc of accounts) {
    if (!parentCodes.has(acc.code) && (!hasAffectable || acc.isAffectable)) leafIds.add(acc.id);
  }
  return leafIds;
}

const empty12 = (): number[] => [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

const sum12Cents = (m: readonly number[]): number => m.reduce((s, v) => s + v, 0);

function calcPctOfSales(amountCents: number, totalIngresosCents: number): number {
  if (totalIngresosCents === 0) return 0;
  return Number(((amountCents / totalIngresosCents) * 100).toFixed(2));
}

function toSummaryLine(monthsCents: readonly number[], totalIngresosCents: number): IncomeStatement12ColSummaryLine {
  const annualCents = sum12Cents(monthsCents);
  return {
    months: monthsCents.map((c) => fromCents(c)),
    annualTotal: fromCents(annualCents),
    pctOfSales: calcPctOfSales(annualCents, totalIngresosCents)
  };
}

/**
 * Calcula el Estado de Resultados Integral mensual (Ene-Dic, 12 columnas) en centavos exactos,
 * excluyendo pólizas de cierre anual y periodo 13 para preservar la lectura real de diciembre.
 */
export function computeMonthlyIncomeStatement12Col(
  company: Pick<Company, 'id'>,
  accounts: readonly Account[],
  polizas: readonly Poliza[],
  year: number,
  options?: { businessSegmentId?: string | null; includeZeroAccounts?: boolean }
): IncomeStatement12ColData {
  const segmentFilter = options?.businessSegmentId?.trim() || null;
  const includeZero = Boolean(options?.includeZeroAccounts);
  const leafIds = resolveLeafAccountIds(accounts);

  const pnlLeaves = new Map<
    string,
    { account: Account; bucket: IncomeStatement12ColBucket; expected: 'ACREEDORA' | 'DEUDORA'; monthsCents: number[] }
  >();

  for (const acc of accounts) {
    if (acc.type !== 'INGRESOS' && acc.type !== 'COSTOS' && acc.type !== 'GASTOS') continue;
    if (!leafIds.has(acc.id)) continue;
    const meta = BUCKET_META[classifyPnlBucket(acc)];
    pnlLeaves.set(acc.id, { account: acc, bucket: meta.key, expected: meta.expected, monthsCents: empty12() });
  }

  for (const poliza of polizas) {
    if (poliza.ejercicio !== year || poliza.origin === 'CIERRE_ANUAL') continue;
    if (poliza.periodo < 1 || poliza.periodo > 12) continue;

    const mIdx = poliza.periodo - 1;
    for (const mov of poliza.movements ?? []) {
      if (segmentFilter && (mov.businessSegmentId ?? null) !== segmentFilter) continue;
      const entry = pnlLeaves.get(mov.accountId);
      if (!entry) continue;

      const cargoCents = toCents(mov.cargo);
      const abonoCents = toCents(mov.abono);
      const signedCents = entry.expected === 'ACREEDORA' ? abonoCents - cargoCents : cargoCents - abonoCents;
      entry.monthsCents[mIdx] = (entry.monthsCents[mIdx] ?? 0) + signedCents;
    }
  }

  const bucketCents: Record<IncomeStatement12ColBucket, number[]> = {
    ingresos: empty12(), costos: empty12(), gastos: empty12(),
    rifProductos: empty12(), rifGastos: empty12(), isrEjercicio: empty12()
  };

  for (const entry of pnlLeaves.values()) {
    const target = bucketCents[entry.bucket];
    for (let m = 0; m < 12; m += 1) target[m] = (target[m] ?? 0) + (entry.monthsCents[m] ?? 0);
  }

  const { ingresos: ingCents, costos: cosCents, gastos: gasCents, rifProductos: rifProdCents, rifGastos: rifGasCents, isrEjercicio: isrCents } = bucketCents;
  const utilidadBrutaCents = empty12();
  const utilidadOperativaCents = empty12();
  const rifNetoCents = empty12();
  const uaiCents = empty12();
  const utilidadNetaCents = empty12();

  for (let m = 0; m < 12; m += 1) {
    utilidadBrutaCents[m] = (ingCents[m] ?? 0) - (cosCents[m] ?? 0);
    utilidadOperativaCents[m] = (utilidadBrutaCents[m] ?? 0) - (gasCents[m] ?? 0);
    rifNetoCents[m] = (rifProdCents[m] ?? 0) - (rifGasCents[m] ?? 0);
    uaiCents[m] = (utilidadOperativaCents[m] ?? 0) + (rifNetoCents[m] ?? 0);
    utilidadNetaCents[m] = (uaiCents[m] ?? 0) - (isrCents[m] ?? 0);
  }

  const totalIngresosCents = sum12Cents(ingCents);
  const groupedRows: Record<IncomeStatement12ColBucket, IncomeStatement12ColAccountRow[]> = {
    ingresos: [], costos: [], gastos: [], rifProductos: [], rifGastos: [], isrEjercicio: []
  };

  for (const entry of pnlLeaves.values()) {
    if (!includeZero && !entry.monthsCents.some((c) => c !== 0)) continue;
    const annualCents = sum12Cents(entry.monthsCents);
    groupedRows[entry.bucket].push({
      id: entry.account.id,
      code: entry.account.code,
      name: entry.account.name,
      level: entry.account.level,
      satGroupCode: entry.account.satGroupCode,
      nature: entry.account.nature,
      bucket: entry.bucket,
      months: entry.monthsCents.map((c) => fromCents(c)),
      annualTotal: fromCents(annualCents),
      pctOfSales: calcPctOfSales(annualCents, totalIngresosCents)
    });
  }

  for (const list of Object.values(groupedRows)) list.sort((a, b) => a.code.localeCompare(b.code));

  return {
    companyId: company.id,
    year,
    businessSegmentId: segmentFilter,
    monthLabels: MONTHS_12_SHORT,
    ...groupedRows,
    totals: {
      ingresos: toSummaryLine(ingCents, totalIngresosCents),
      costos: toSummaryLine(cosCents, totalIngresosCents),
      utilidadBruta: toSummaryLine(utilidadBrutaCents, totalIngresosCents),
      gastos: toSummaryLine(gasCents, totalIngresosCents),
      utilidadOperativa: toSummaryLine(utilidadOperativaCents, totalIngresosCents),
      rifProductos: toSummaryLine(rifProdCents, totalIngresosCents),
      rifGastos: toSummaryLine(rifGasCents, totalIngresosCents),
      rifNeto: toSummaryLine(rifNetoCents, totalIngresosCents),
      utilidadAntesImpuestos: toSummaryLine(uaiCents, totalIngresosCents),
      isr: toSummaryLine(isrCents, totalIngresosCents),
      utilidadNeta: toSummaryLine(utilidadNetaCents, totalIngresosCents)
    }
  };
}
