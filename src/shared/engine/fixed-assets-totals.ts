import type { FixedAssetWithCalculation, FixedAssetsResponse } from '../types';
import { fromCents, sumCents } from './invariants-and-math';

/**
 * Totales vigentes del módulo de activos fijos (P1-10).
 * Los activos con estatus `BAJA` ya no forman parte del activo vigente, por lo que
 * se excluyen de MOI, depreciación mensual/acumulada y valor neto en libros.
 */
export function computeFixedAssetsTotals(
  assets: readonly FixedAssetWithCalculation[]
): FixedAssetsResponse['totals'] {
  const live = assets.filter((a) => a.estatus !== 'BAJA');
  return {
    totalMoi: fromCents(sumCents(live.map((a) => a.montoOriginalInversion))),
    totalDepreciacionMensualContable: fromCents(sumCents(live.map((a) => a.depreciacionMensualContable))),
    totalDepreciacionMensualFiscal: fromCents(sumCents(live.map((a) => a.depreciacionMensualFiscalActualizada))),
    totalDepreciacionAcumulada: fromCents(sumCents(live.map((a) => a.depreciacionAcumuladaTotal))),
    totalValorNetoEnLibros: fromCents(sumCents(live.map((a) => a.valorNetoEnLibros)))
  };
}
