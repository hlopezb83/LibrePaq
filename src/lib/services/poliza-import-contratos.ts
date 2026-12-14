import type { PolizaType } from '../../shared/types';
import { type RawImportGroup } from './poliza-import-formats';

/** Ronda 16 (P2-10): coherencia entre la columna Periodo y la fecha calendario. */
export function validatePolizaImportPeriodo(g: RawImportGroup, validDate: boolean): string[] {
  if (g.periodoInvalido) {
    return [`Periodo "${g.periodoInvalido}" inválido (usa 1..13; 13 = Ajuste/Cierre Anual)`];
  }
  if (!validDate || g.periodo === undefined || g.periodo === null) return [];
  const month = Number(g.fecha.slice(5, 7));
  if (g.periodo === 13 && month !== 12) {
    return ['El Periodo 13 (Ajuste/Cierre Anual) solo admite fechas de diciembre'];
  }
  if (g.periodo !== 13 && g.periodo !== month) {
    return [`El Periodo ${g.periodo} no coincide con el mes de la fecha (${month})`];
  }
  return [];
}

export interface ParsedPolizaImportMovement {
  accountCode: string;
  accountId: string;
  accountName: string;
  referencia: string;
  concepto: string;
  cargo: number;
  abono: number;
  cfdiUuid: string | null;
  error?: string;
}

export interface ParsedPolizaImportItem {
  key: string;
  fecha: string;
  ejercicio: number;
  periodo: number;
  tipo: PolizaType;
  concepto: string;
  totalCargos: number;
  totalAbonos: number;
  isBalanced: boolean;
  isPeriodLocked: boolean;
  hasAccountError: boolean;
  canImport: boolean;
  errors: string[];
  warnings: string[];
  movements: ParsedPolizaImportMovement[];
}

export interface PolizaImportPreview {
  polizas: ParsedPolizaImportItem[];
  validCount: number;
  lockedCount: number;
  unbalancedCount: number;
  accountErrorCount: number;
  globalErrors: string[];
  globalWarnings: string[];
}
