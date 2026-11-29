import type {
  Account,
  FixedAssetCategory,
  FixedAssetRecord,
  FixedAssetWithCalculation
} from '../types';
import { SAFETY_BOUNDS } from '../sat-constants';
import { parseCalendarDate } from '../date-utils';
import { calculateInpcFactor, getInpcMedioPeriodo } from '../sat-inpc-catalog';
import {
  assertAccountingInvariant,
  fromCents,
  sumCents,
  toCents
} from './invariants-and-math';
import {
  resolveFiscalAccount,
  type AutoPolizaMovementDraft,
  type AutoPolizaPlan
} from './auto-poliza.engine';
import {
  resolveFiscalDepreciableMoiCents,
  type CustomInpcLike
} from './fixed-assets-disposal';

export {
  buildFixedAssetDisposalPolizaPlan,
  computeFixedAssetDisposalSummary,
  type BajaIvaRatePct,
  type CustomInpcLike,
  type FixedAssetDisposalSummary
} from './fixed-assets-disposal';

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

export function resolveLisrInpcMedioPeriodo(
  fechaAdquisicion: string | undefined,
  fiscalYear: number,
  customInpcEntries?: ReadonlyArray<CustomInpcLike>
): number {
  if (!fechaAdquisicion) return getInpcMedioPeriodo(fiscalYear, 6, customInpcEntries);
  const acq = parseCalendarDate(fechaAdquisicion, fiscalYear, 1);
  if (acq.year === fiscalYear) {
    const medioMonth = Math.min(12, Math.max(1, acq.month + Math.floor((12 - acq.month) / 2)));
    return getInpcMedioPeriodo(fiscalYear, medioMonth, customInpcEntries);
  }
  return getInpcMedioPeriodo(fiscalYear, 6, customInpcEntries);
}

export function extractDepreciatedAssetCodes(
  polizas: ReadonlyArray<{
    concepto: string;
    origin?: string | null;
    movements?: ReadonlyArray<{ referencia?: string | null }>;
  }>
): Set<string> {
  const codes = new Set<string>();
  for (const p of polizas) {
    if (!hasExistingDepreciationPoliza([p])) continue;
    for (const m of p.movements ?? []) {
      const ref = m.referencia ?? '';
      if (ref.startsWith('DEP-')) codes.add(ref.slice(4));
    }
  }
  return codes;
}

export function resolveMesesDepreciadosAlCorte(
  mesesDepreciadosPrevios: number,
  entriesUpToCutoff: number,
  totalEntries: number
): number {
  const rawPrev = Math.max(0, Math.floor(mesesDepreciadosPrevios));
  if (totalEntries <= 0) return rawPrev;
  const baselinePre = Math.max(0, rawPrev - Math.max(0, Math.floor(totalEntries)));
  return baselinePre + Math.max(0, Math.floor(entriesUpToCutoff));
}

export function computeFixedAssetWithDepreciation(
  asset: FixedAssetRecord,
  targetPeriod?: {
    ejercicio: number;
    periodo: number;
    alreadyDepreciatedThisPeriod?: boolean;
    depreciatedAssetCodes?: ReadonlySet<string>;
    customInpcEntries?: ReadonlyArray<CustomInpcLike>;
    mesesDepreciadosAlCorteByAssetId?: ReadonlyMap<string, number>;
    mesesDepreciadosAlCorte?: number;
  },
  customInpcEntries?: ReadonlyArray<CustomInpcLike>
): FixedAssetWithCalculation {
  const moiCents = Math.max(0, toCents(asset.montoOriginalInversion));
  const annualRate = Math.max(0, Math.min(100, asset.tasaAnualPct)) / 100;

  let notYetDepreciable = false;
  const isPeriod13 = targetPeriod?.periodo === 13;
  if (targetPeriod && asset.fechaAdquisicion && !isPeriod13) {
    const acq = parseCalendarDate(asset.fechaAdquisicion, targetPeriod.ejercicio, 1);
    const effectiveMonth = Math.min(12, targetPeriod.periodo);
    // Art. 31 LISR: se deprecia por meses completos posteriores al mes de adquisición
    if (acq.year > targetPeriod.ejercicio || (acq.year === targetPeriod.ejercicio && acq.month >= effectiveMonth)) {
      notYetDepreciable = true;
    }
  }

  const resolvedCorte =
    targetPeriod?.mesesDepreciadosAlCorte ??
    targetPeriod?.mesesDepreciadosAlCorteByAssetId?.get(asset.id);
  const rawPriorMonths =
    resolvedCorte !== undefined
      ? Math.max(0, Math.floor(resolvedCorte))
      : Math.max(0, Math.floor(asset.mesesDepreciadosPrevios));
  const includedInPeriodPoliza = Boolean(targetPeriod?.alreadyDepreciatedThisPeriod) &&
    (!targetPeriod?.depreciatedAssetCodes || targetPeriod.depreciatedAssetCodes.has(asset.codigo));

  let isRetiredAtTarget = asset.estatus === 'BAJA';
  if (targetPeriod && asset.estatus === 'BAJA' && asset.fechaBaja) {
    const baja = parseCalendarDate(asset.fechaBaja, targetPeriod.ejercicio, 1);
    const effectiveMonth = isPeriod13 ? 12 : Math.min(12, targetPeriod.periodo);
    isRetiredAtTarget =
      baja.year < targetPeriod.ejercicio ||
      (baja.year === targetPeriod.ejercicio && baja.month <= effectiveMonth);
  }

  const isFinalMonthDisplay = asset.estatus === 'TOTALMENTE_DEPRECIADO' && includedInPeriodPoliza && rawPriorMonths > 0;
  const isActiveAtTarget = targetPeriod
    ? !isRetiredAtTarget && (asset.estatus !== 'TOTALMENTE_DEPRECIADO' || isFinalMonthDisplay || resolvedCorte !== undefined)
    : asset.estatus === 'ACTIVO';
  const isDepreciableNow = isActiveAtTarget && !notYetDepreciable && !isPeriod13;

  const priorMonths = includedInPeriodPoliza && isDepreciableNow && rawPriorMonths > 0 ? rawPriorMonths - 1 : rawPriorMonths;
  const priorAccumulatedCents = priorMonths > 0 ? Math.min(moiCents, Math.round((moiCents * annualRate * priorMonths) / 12)) : 0;
  const totalAtTargetMonthCents = isDepreciableNow ? Math.min(moiCents, Math.round((moiCents * annualRate * (priorMonths + 1)) / 12)) : priorAccumulatedCents;
  const remainingDepreciableCents = Math.max(0, moiCents - priorAccumulatedCents);
  const currentMonthCents = isDepreciableNow ? Math.min(Math.max(0, totalAtTargetMonthCents - priorAccumulatedCents), remainingDepreciableCents) : 0;
  const totalAccumulatedCents = Math.min(moiCents, priorAccumulatedCents + currentMonthCents);
  const netBookValueCents = Math.max(0, moiCents - totalAccumulatedCents);

  const inpcEntries = customInpcEntries ?? targetPeriod?.customInpcEntries;
  const inpcBase = asset.inpcAdquisicion > 0 ? asset.inpcAdquisicion : 1;
  const inpcCurrent = targetPeriod
    ? resolveLisrInpcMedioPeriodo(asset.fechaAdquisicion, targetPeriod.ejercicio, inpcEntries)
    : asset.inpcMedioPeriodo > 0 ? asset.inpcMedioPeriodo : inpcBase;
  const factorActualizacionInpc = calculateInpcFactor(inpcBase, inpcCurrent);

  const fiscalMoiCents = resolveFiscalDepreciableMoiCents(asset, moiCents);
  const priorFiscalAccumCents = priorMonths > 0 ? Math.min(fiscalMoiCents, Math.round((fiscalMoiCents * annualRate * priorMonths) / 12)) : 0;
  const totalFiscalAtTargetMonthCents = isDepreciableNow ? Math.min(fiscalMoiCents, Math.round((fiscalMoiCents * annualRate * (priorMonths + 1)) / 12)) : priorFiscalAccumCents;
  const remainingFiscalBaseCents = Math.max(0, fiscalMoiCents - priorFiscalAccumCents);
  const cappedFiscalBaseMonthCents = isDepreciableNow ? Math.min(Math.max(0, totalFiscalAtTargetMonthCents - priorFiscalAccumCents), remainingFiscalBaseCents) : 0;
  const fiscalMonthlyCents = Math.round(cappedFiscalBaseMonthCents * factorActualizacionInpc);

  return {
    ...asset,
    depreciacionMensualContable: fromCents(currentMonthCents),
    depreciacionAcumuladaTotal: fromCents(totalAccumulatedCents),
    valorNetoEnLibros: fromCents(netBookValueCents),
    factorActualizacionInpc,
    depreciacionMensualFiscalActualizada: fromCents(fiscalMonthlyCents)
  };
}

/**
 * Genera el plan de Póliza de Diario de Depreciación Mensual para todos los activos fijos activos.
 */
export function buildDepreciationPolizaPlan(
  assets: readonly FixedAssetRecord[],
  accounts: readonly Account[],
  periodLabel: string,
  targetPeriod?: {
    ejercicio: number;
    periodo: number;
    mesesDepreciadosAlCorteByAssetId?: ReadonlyMap<string, number>;
  },
  customInpcEntries?: ReadonlyArray<CustomInpcLike>
): AutoPolizaPlan {
  assertAccountingInvariant(
    accounts.length > 0,
    'EMPTY_ACCOUNTS',
    'El catálogo de cuentas está vacío.'
  );

  const movements: AutoPolizaMovementDraft[] = [];
  const maxPairs = Math.floor(SAFETY_BOUNDS.MAX_POLIZA_MOVEMENTS / 2);
  const activeAssets = assets.filter((a) => a.estatus === 'ACTIVO');

  for (const rawAsset of activeAssets) {
    if (movements.length / 2 >= maxPairs) break;

    const calc = computeFixedAssetWithDepreciation(rawAsset, targetPeriod, customInpcEntries);
    const depCents = toCents(calc.depreciacionMensualContable);
    if (depCents <= 0) continue;

    const accGasto = resolveFiscalAccount(accounts, 'GASTO_DEPRECIACION', rawAsset.cuentaGastoDepCode);
    const accDepAcum = resolveFiscalAccount(accounts, 'DEPRECIACION_ACUMULADA', rawAsset.cuentaDepAcumCode);

    movements.push(
      { accountId: accGasto.id, accountCode: accGasto.code, accountName: accGasto.name, referencia: `DEP-${rawAsset.codigo}`, cargo: fromCents(depCents), abono: 0, concepto: `Depreciación mensual (${rawAsset.tasaAnualPct}% anual) - ${rawAsset.nombre}` },
      { accountId: accDepAcum.id, accountCode: accDepAcum.code, accountName: accDepAcum.name, referencia: `DEP-${rawAsset.codigo}`, cargo: 0, abono: fromCents(depCents), concepto: `Depreciación acumulada ${periodLabel} - ${rawAsset.nombre}` }
    );
  }

  assertAccountingInvariant(
    movements.length >= 2,
    'NO_DEPRECIABLE_ASSETS',
    'No existen activos fijos vigentes con importe por depreciar en este periodo.'
  );

  const totalCargoCents = sumCents(movements.map((m) => m.cargo));
  const totalAbonoCents = sumCents(movements.map((m) => m.abono));

  return {
    polizaType: 'DIARIO',
    polizaConcept: `Depreciación Contable Mensual de Activos Fijos (${periodLabel})`,
    movements,
    totalCargo: fromCents(totalCargoCents),
    totalAbono: fromCents(totalAbonoCents),
    isBalanced: totalCargoCents > 0 && totalCargoCents === totalAbonoCents
  };
}

/**
 * Calcula el nuevo acumulado de meses depreciados y estatus tras contabilizar la depreciación del periodo.
 */
export function computeAssetPostDepreciationUpdate(
  asset: FixedAssetRecord,
  targetPeriod?: {
    ejercicio: number;
    periodo: number;
    mesesDepreciadosAlCorteByAssetId?: ReadonlyMap<string, number>;
  }
): { mesesDepreciadosPrevios: number; estatus: FixedAssetRecord['estatus'] } | null {
  if (asset.estatus !== 'ACTIVO') return null;
  const calc = computeFixedAssetWithDepreciation(asset, targetPeriod);
  if (toCents(calc.depreciacionMensualContable) <= 0) return null;

  const nextMonths = Math.max(0, Math.floor(asset.mesesDepreciadosPrevios)) + 1;
  const moiCents = Math.max(0, toCents(asset.montoOriginalInversion));
  const totalAccumCents = toCents(calc.depreciacionAcumuladaTotal);
  const nextEstatus: FixedAssetRecord['estatus'] =
    moiCents > 0 && totalAccumCents >= moiCents ? 'TOTALMENTE_DEPRECIADO' : 'ACTIVO';

  return { mesesDepreciadosPrevios: nextMonths, estatus: nextEstatus };
}

/**
 * Verifica si ya existe una póliza de depreciación mensual registrada en el periodo.
 */
export function hasExistingDepreciationPoliza(
  polizas: ReadonlyArray<{ concepto: string; origin?: string | null }>
): boolean {
  return polizas.some((p) => {
    if (p.origin === 'DEPRECIACION') return true;
    const norm = p.concepto.trim().toLowerCase();
    return (
      norm.startsWith('depreciación contable mensual de activos fijos') ||
      norm.startsWith('depreciacion contable mensual de activos fijos') ||
      norm.startsWith('depreciación mensual activos fijos') ||
      norm.startsWith('depreciacion mensual activos fijos')
    );
  });
}
