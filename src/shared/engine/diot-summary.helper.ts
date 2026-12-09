import type { DiotSupplierRow } from '../types';
import { toCents } from './invariants-and-math';

export interface DiotPaidBasesSummaryCents {
  base16Cents: number;
  base8Cents: number;
  importacionesTangibles16Cents: number;
  importacionesIntangibles16Cents: number;
  totalBasePagadaCents: number;
}

/**
 * Calcula en centavos exactos las bases gravadas pagadas DIOT (16%, 8% fronterizo e importaciones 16%)
 * usando las propiedades tipadas de cada fila, con respaldo al layout 54-campos solo si faltan campos explícitos.
 */
export function summarizeDiotPaidBasesCents(
  rows: readonly Pick<
    DiotSupplierRow,
    'actosPagados16' | 'actosPagados8' | 'importacionesTangibles16' | 'importacionesIntangibles16' | 'batchLine'
  >[],
  fallbackActosPagados16 = 0
): DiotPaidBasesSummaryCents {
  if (rows.length === 0) {
    const fallbackCents = toCents(fallbackActosPagados16);
    return {
      base16Cents: fallbackCents,
      base8Cents: 0,
      importacionesTangibles16Cents: 0,
      importacionesIntangibles16Cents: 0,
      totalBasePagadaCents: fallbackCents
    };
  }

  let base16Cents = 0;
  let base8Cents = 0;
  let importacionesTangibles16Cents = 0;
  let importacionesIntangibles16Cents = 0;

  for (const r of rows) {
    base16Cents += toCents(r.actosPagados16);
    base8Cents += toCents(r.actosPagados8 ?? 0);

    let impTang = r.importacionesTangibles16;
    let impIntang = r.importacionesIntangibles16;
    if ((impTang === undefined || impIntang === undefined) && r.batchLine) {
      const cols = r.batchLine.split('|');
      if (impTang === undefined) impTang = Number(cols[13] || 0);
      if (impIntang === undefined) impIntang = Number(cols[15] || 0);
    }
    importacionesTangibles16Cents += toCents(impTang ?? 0);
    importacionesIntangibles16Cents += toCents(impIntang ?? 0);
  }

  return {
    base16Cents,
    base8Cents,
    importacionesTangibles16Cents,
    importacionesIntangibles16Cents,
    totalBasePagadaCents:
      base16Cents + base8Cents + importacionesTangibles16Cents + importacionesIntangibles16Cents
  };
}
