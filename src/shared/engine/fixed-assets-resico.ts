import type { FixedAssetCategory, FixedAssetRecord } from '../types';
import { parseCalendarDate } from '../date-utils';
import { fromCents, toCents } from './invariants-and-math';

export const RESICO_PM_ANNUAL_INVESTMENT_CAP_MXN = 3_000_000;

const RESICO_PM_ANNUAL_INVESTMENT_CAP_CENTS = RESICO_PM_ANNUAL_INVESTMENT_CAP_MXN * 100;

/**
 * Porcentajes máximos autorizados de deducción de inversiones para Personas Morales RESICO (Art. 209 LISR).
 * Aplican mientras el monto total de las inversiones en el ejercicio no exceda de $3,000,000.00 MXN.
 */
export const RESICO_PM_DEPRECIATION_RATES: Record<
  FixedAssetCategory,
  { minPct: number; maxPct: number; defaultPct: number; label: string }
> = {
  EDIFICIOS_5: { minPct: 13, maxPct: 13, defaultPct: 13, label: 'Construcciones (13%)' },
  MOBILIARIO_10: { minPct: 25, maxPct: 25, defaultPct: 25, label: 'Mobiliario y equipo de oficina (25%)' },
  COMPUTO_30: { minPct: 50, maxPct: 50, defaultPct: 50, label: 'Equipo de cómputo (50%)' },
  TRANSPORTE_25: { minPct: 25, maxPct: 25, defaultPct: 25, label: 'Equipo de transporte (25%)' },
  MAQUINARIA_10: { minPct: 10, maxPct: 25, defaultPct: 25, label: 'Maquinaria y equipo (10%–25%)' }
};

export interface ResicoPmInvestmentCapResult {
  ejercicio: number;
  totalMoiEjercicio: number;
  capMxn: number;
  exceeded: boolean;
  excessMxn: number;
  assetCount: number;
  warningMessage: string | null;
}

/**
 * Evalúa el tope anual de $3,000,000.00 MXN en adquisiciones de activos fijos
 * para aplicar las tasas aceleradas de RESICO Personas Morales (Art. 209 LISR).
 */
export function evaluateResicoPmInvestmentCap(
  assets: readonly FixedAssetRecord[],
  ejercicio: number
): ResicoPmInvestmentCapResult {
  let totalMoiCents = 0;
  let assetCount = 0;

  for (const asset of assets) {
    if (!asset.fechaAdquisicion) continue;
    const acq = parseCalendarDate(asset.fechaAdquisicion, ejercicio, 1);
    if (acq.year !== ejercicio) continue;
    totalMoiCents += Math.max(0, toCents(asset.montoOriginalInversion));
    assetCount += 1;
  }

  const exceeded = totalMoiCents > RESICO_PM_ANNUAL_INVESTMENT_CAP_CENTS;
  const excessCents = exceeded ? totalMoiCents - RESICO_PM_ANNUAL_INVESTMENT_CAP_CENTS : 0;
  const totalMoiEjercicio = fromCents(totalMoiCents);
  const excessMxn = fromCents(excessCents);

  return {
    ejercicio,
    totalMoiEjercicio,
    capMxn: RESICO_PM_ANNUAL_INVESTMENT_CAP_MXN,
    exceeded,
    excessMxn,
    assetCount,
    warningMessage: exceeded
      ? `Las inversiones adquiridas en ${ejercicio} ($${totalMoiEjercicio.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN) exceden el tope de $3,000,000.00 MXN del Art. 209 LISR; aplican tasas generales del Título II (Art. 34 LISR).`
      : null
  };
}
