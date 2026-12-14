import { db, mapFixedAssetRow, type FixedAssetDbRow } from '../connection';
import { computeFixedAssetWithDepreciation } from '../../shared/accounting-engine';
import { extractDepreciatedAssetCodes, hasExistingDepreciationPoliza } from '../../shared/engine/fixed-assets.engine';
import type { FixedAssetsResponse } from '../../shared/types';
import { listCustomInpcEntriesSqlite } from './fixed-assets-inpc.repo';
import { getSqliteDepreciationHistoryMap } from './fixed-assets-ledger';
import { getPolizas } from './polizas.repo';
import { computeFixedAssetsTotals } from '../../shared/engine/fixed-assets-totals';

export function getFixedAssetsResponse(companyId: string, year?: number, period?: number): FixedAssetsResponse {
  const rows = db
    .query<FixedAssetDbRow, [string]>('SELECT * FROM fixed_assets WHERE company_id = ? ORDER BY fecha_adquisicion ASC, codigo ASC')
    .all(companyId);
  const mappedAssets = rows.map(mapFixedAssetRow);

  let targetPeriod: {
    ejercicio: number;
    periodo: number;
    alreadyDepreciatedThisPeriod?: boolean;
    depreciatedAssetCodes?: ReadonlySet<string>;
    mesesDepreciadosAlCorteByAssetId?: ReadonlyMap<string, number>;
  } | undefined;
  if (year && period) {
    const periodPolizas = getPolizas(companyId, year, period);
    const history = getSqliteDepreciationHistoryMap(companyId, mappedAssets, year, period);
    const hasPol = hasExistingDepreciationPoliza(periodPolizas);
    const codeSet = hasPol ? extractDepreciatedAssetCodes(periodPolizas) : new Set<string>();
    for (const a of mappedAssets) {
      if (history.depreciatedAssetIdsInPeriod.has(a.id)) codeSet.add(a.codigo);
    }
    const alreadyDepreciatedThisPeriod = hasPol || history.depreciatedAssetIdsInPeriod.size > 0;
    targetPeriod = {
      ejercicio: year,
      periodo: period,
      alreadyDepreciatedThisPeriod,
      depreciatedAssetCodes: alreadyDepreciatedThisPeriod ? codeSet : undefined,
      mesesDepreciadosAlCorteByAssetId: history.mesesAlCorteByAssetId
    };
  }
  const customInpcEntries = listCustomInpcEntriesSqlite(companyId);
  const assets = mappedAssets.map((r) =>
    computeFixedAssetWithDepreciation(r, targetPeriod, customInpcEntries)
  );
  return {
    assets,
    totals: computeFixedAssetsTotals(assets)
  };
}
