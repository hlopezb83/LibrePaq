import { sanitizeSpreadsheetText } from '../date-utils';
import type { Account, AccountNature, Company, Poliza } from '../types';
import { classifyPnlBucket, type PnlBucket } from './financial-reports-helpers';
import { fromCents, toCents } from './invariants-and-math';

export const MONTHS_12_SHORT = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'
] as const;

export type IncomeStatement12ColBucket =
  | 'ingresos' | 'costos' | 'gastos' | 'rifProductos' | 'rifGastos' | 'isrEjercicio';

export interface IncomeStatement12ColAccountRow {
  id: string;
  code: string;
  name: string;
  level: number;
  satGroupCode: string;
  nature: AccountNature;
  bucket: IncomeStatement12ColBucket;
  months: number[];
  annualTotal: number;
  pctOfSales: number;
}

export interface IncomeStatement12ColSummaryLine {
  months: number[];
  annualTotal: number;
  pctOfSales: number;
}

export interface IncomeStatement12ColData {
  companyId: string;
  year: number;
  businessSegmentId: string | null;
  monthLabels: readonly string[];
  ingresos: IncomeStatement12ColAccountRow[];
  costos: IncomeStatement12ColAccountRow[];
  gastos: IncomeStatement12ColAccountRow[];
  rifProductos: IncomeStatement12ColAccountRow[];
  rifGastos: IncomeStatement12ColAccountRow[];
  isrEjercicio: IncomeStatement12ColAccountRow[];
  totals: {
    ingresos: IncomeStatement12ColSummaryLine;
    costos: IncomeStatement12ColSummaryLine;
    utilidadBruta: IncomeStatement12ColSummaryLine;
    gastos: IncomeStatement12ColSummaryLine;
    utilidadOperativa: IncomeStatement12ColSummaryLine;
    rifProductos: IncomeStatement12ColSummaryLine;
    rifGastos: IncomeStatement12ColSummaryLine;
    rifNeto: IncomeStatement12ColSummaryLine;
    utilidadAntesImpuestos: IncomeStatement12ColSummaryLine;
    isr: IncomeStatement12ColSummaryLine;
    utilidadNeta: IncomeStatement12ColSummaryLine;
  };
}

const BUCKET_META: Record<PnlBucket, { key: IncomeStatement12ColBucket; expected: 'ACREEDORA' | 'DEUDORA' }> = {
  INGRESOS: { key: 'ingresos', expected: 'ACREEDORA' },
  COSTOS: { key: 'costos', expected: 'DEUDORA' },
  GASTOS: { key: 'gastos', expected: 'DEUDORA' },
  RIF_PRODUCTOS: { key: 'rifProductos', expected: 'ACREEDORA' },
  RIF_GASTOS: { key: 'rifGastos', expected: 'DEUDORA' },
  ISR: { key: 'isrEjercicio', expected: 'DEUDORA' }
};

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

function escapeCsvCell(val: string | number): string {
  if (typeof val === 'number') return String(val);
  const str = sanitizeSpreadsheetText(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const formatSummaryCsvRow = (label: string, s: IncomeStatement12ColSummaryLine): Array<string | number> => [
  label, ...s.months, s.annualTotal, `${s.pctOfSales.toFixed(1)}%`
];

const formatAccountCsvRow = (r: IncomeStatement12ColAccountRow): Array<string | number> => [
  `${r.code} ${r.name}`, ...r.months, r.annualTotal, `${r.pctOfSales.toFixed(1)}%`
];

/**
 * Genera el CSV UTF-8 con BOM del Estado de Resultados 12 Columnas (15 columnas: Cuenta, Ene..Dic, Total Anual, % Ventas).
 */
export function buildIncomeStatement12ColCsv(
  data: IncomeStatement12ColData,
  company: Pick<Company, 'name' | 'rfc'>,
  segmentLabel?: string | null
): string {
  const headers = ['Cuenta', ...data.monthLabels, 'Total Anual', '% Ventas'];
  const t = data.totals;
  const rows: Array<Array<string | number>> = [
    ...data.ingresos.map(formatAccountCsvRow),
    formatSummaryCsvRow('Total Ingresos Netos', t.ingresos),
    ...data.costos.map(formatAccountCsvRow),
    formatSummaryCsvRow('Total Costo de Ventas', t.costos),
    formatSummaryCsvRow(t.utilidadBruta.annualTotal < 0 ? '(=) Pérdida Bruta' : '(=) Utilidad Bruta', t.utilidadBruta),
    ...data.gastos.map(formatAccountCsvRow),
    formatSummaryCsvRow('Total Gastos de Operación', t.gastos),
    formatSummaryCsvRow(
      t.utilidadOperativa.annualTotal < 0 ? '(=) Pérdida de Operación' : '(=) Utilidad de Operación',
      t.utilidadOperativa
    ),
    ...data.rifProductos.map(formatAccountCsvRow),
    ...data.rifGastos.map(formatAccountCsvRow),
    ...(data.rifProductos.length > 0 || data.rifGastos.length > 0 || t.rifNeto.annualTotal !== 0
      ? [formatSummaryCsvRow('(=) RIF Neto (702 - 701)', t.rifNeto)]
      : []),
    formatSummaryCsvRow(
      t.utilidadAntesImpuestos.annualTotal < 0 ? '(=) Pérdida antes de Impuestos' : '(=) Utilidad antes de Impuestos',
      t.utilidadAntesImpuestos
    ),
    ...data.isrEjercicio.map(formatAccountCsvRow),
    ...(data.isrEjercicio.length > 0 || t.isr.annualTotal !== 0
      ? [formatSummaryCsvRow('Total ISR del Ejercicio', t.isr)]
      : []),
    formatSummaryCsvRow(
      t.utilidadNeta.annualTotal < 0 ? '(=) Pérdida Neta del Ejercicio' : '(=) Utilidad Neta del Ejercicio',
      t.utilidadNeta
    ),
    [
      'Empresa / Segmento', `${company.name} (${company.rfc})`, `Ejercicio ${data.year}`,
      segmentLabel?.trim() || 'Consolidado', '', '', '', '', '', '', '', '', '', '', ''
    ]
  ];
  const lines = [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))];
  return '\uFEFF' + lines.join('\r\n');
}
