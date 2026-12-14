import type { AccountNature } from '../types';
import { type PnlBucket } from './financial-reports-helpers';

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

export const BUCKET_META: Record<PnlBucket, { key: IncomeStatement12ColBucket; expected: 'ACREEDORA' | 'DEUDORA' }> = {
  INGRESOS: { key: 'ingresos', expected: 'ACREEDORA' },
  COSTOS: { key: 'costos', expected: 'DEUDORA' },
  GASTOS: { key: 'gastos', expected: 'DEUDORA' },
  RIF_PRODUCTOS: { key: 'rifProductos', expected: 'ACREEDORA' },
  RIF_GASTOS: { key: 'rifGastos', expected: 'DEUDORA' },
  ISR: { key: 'isrEjercicio', expected: 'DEUDORA' }
};
