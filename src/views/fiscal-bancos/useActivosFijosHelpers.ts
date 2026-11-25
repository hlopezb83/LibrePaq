import {
  computeFixedAssetWithDepreciation,
  extractDepreciatedAssetCodes,
  type CustomInpcLike
} from '../../shared/engine/fixed-assets.engine';
import { fromCents, sumCents } from '../../shared/engine/invariants-and-math';
import type { FixedAssetsResponse, Poliza } from '../../shared/types';

export function adjustLocalAssetsWithInpc(
  rawData: FixedAssetsResponse,
  periodPolizas: readonly Poliza[],
  year: number,
  activePeriod: number,
  customInpcEntries: readonly CustomInpcLike[]
): FixedAssetsResponse {
  const depreciatedAssetCodes = extractDepreciatedAssetCodes(periodPolizas);
  const adjusted = rawData.assets.map((a) =>
    computeFixedAssetWithDepreciation(
      a,
      {
        ejercicio: year,
        periodo: activePeriod,
        alreadyDepreciatedThisPeriod: true,
        depreciatedAssetCodes
      },
      customInpcEntries
    )
  );
  return {
    assets: adjusted,
    totals: {
      totalMoi: fromCents(sumCents(adjusted.map((a) => a.montoOriginalInversion))),
      totalDepreciacionMensualContable: fromCents(
        sumCents(adjusted.map((a) => a.depreciacionMensualContable))
      ),
      totalDepreciacionMensualFiscal: fromCents(
        sumCents(adjusted.map((a) => a.depreciacionMensualFiscalActualizada))
      ),
      totalDepreciacionAcumulada: fromCents(
        sumCents(adjusted.map((a) => a.depreciacionAcumuladaTotal))
      ),
      totalValorNetoEnLibros: fromCents(sumCents(adjusted.map((a) => a.valorNetoEnLibros)))
    }
  };
}

export function computeNextSuggestedAssetCode(rawData: FixedAssetsResponse | undefined): string {
  const list = rawData?.assets ?? [];
  let maxNum = 0;
  for (const a of list) {
    const m = /^AF-(\d+)$/i.exec(a.codigo.trim());
    if (m?.[1]) maxNum = Math.max(maxNum, Number.parseInt(m[1], 10));
  }
  return `AF-${String(maxNum + 1).padStart(3, '0')}`;
}
