import type { FixedAssetRecord as FaRecord } from '../types/fiscal.types';

const LISR_ART36_AUTO_COMBUSTION_CAP_CENTS = 17_500_000;

const LISR_ART36_AUTO_ELECTRICO_CAP_CENTS = 25_000_000;

export const ART_34_MAX_RATES: Record<FaRecord['categoria'], number> = {
  EDIFICIOS_5: 5,
  MOBILIARIO_10: 10,
  COMPUTO_30: 30,
  TRANSPORTE_25: 25,
  MAQUINARIA_10: 10
};

export function resolveFiscalDepreciableMoiCents(asset: FaRecord, moiCents: number): number {
  if (asset.categoria !== 'TRANSPORTE_25') return moiCents;
  const capType = (asset.vehicleCapType ?? '').trim().toUpperCase();
  if (capType === 'CARGA_EXENTO' || capType === 'NONE') return moiCents;
  if (capType === 'AUTO_ELECTRICO' || capType === 'ELECTRICO') {
    return Math.min(moiCents, LISR_ART36_AUTO_ELECTRICO_CAP_CENTS);
  }
  if (capType === 'AUTO_COMBUSTION' || capType === 'COMBUSTION') {
    return Math.min(moiCents, LISR_ART36_AUTO_COMBUSTION_CAP_CENTS);
  }
  const lower = asset.nombre.toLowerCase();
  if (
    lower.includes('camión') ||
    lower.includes('camion') ||
    lower.includes('tracto') ||
    lower.includes('montacarga') ||
    lower.includes('reparto')
  ) {
    return moiCents;
  }
  const isElec =
    lower.includes('eléctric') ||
    lower.includes('electric') ||
    lower.includes('híbrid') ||
    lower.includes('hibrid') ||
    lower.includes('phev') ||
    /\bev\b/i.test(lower);
  return Math.min(moiCents, isElec ? LISR_ART36_AUTO_ELECTRICO_CAP_CENTS : LISR_ART36_AUTO_COMBUSTION_CAP_CENTS);
}

export function annualDepreciationRate(pct: number): number {
  return Math.max(0, Math.min(100, pct)) / 100;
}

function nominalDepreciationCents(moiCents: number, annualRate: number, months: number): number {
  return Math.min(moiCents, Math.round((moiCents * annualRate * months) / 12));
}

export function accumulatedDepreciationCents(moiCents: number, annualRate: number, months: number): number {
  return months > 0 ? nominalDepreciationCents(moiCents, annualRate, months) : 0;
}

export function assetDepreciationStatus(
  moiCents: number, annualRate: number, months: number, previous?: string, override?: FaRecord['estatus']
): FaRecord['estatus'] {
  if (override !== undefined) return override;
  if (previous === 'BAJA') return 'BAJA';
  return moiCents > 0 && nominalDepreciationCents(moiCents, annualRate, months) >= moiCents
    ? 'TOTALMENTE_DEPRECIADO'
    : 'ACTIVO';
}

// Redondear los acumulados antes de restar conserva los centavos del último mes.
export function depreciationForMonth(moiCents: number, annualRate: number, priorMonths: number, active = true) {
  const prior = accumulatedDepreciationCents(moiCents, annualRate, priorMonths);
  if (!active) return { monthCents: 0, totalCents: prior };
  const next = nominalDepreciationCents(moiCents, annualRate, priorMonths + 1);
  const monthCents = Math.min(Math.max(0, next - prior), Math.max(0, moiCents - prior));
  return { monthCents, totalCents: Math.min(moiCents, prior + monthCents) };
}

export function computeBajaPendingNominal(
  asset: FaRecord,
  ejercicio: number,
  fiscalMoiCents: number,
  annualRate: number,
  bajaMonth: number,
  acqYear: number,
  acqMonth: number
): {
  startM: number;
  lastUsedMonth: number;
  usedMonths: number;
  usedBaseCents: number[];
  pendingNominalCents: number;
} {
  const startM = acqYear === ejercicio ? acqMonth + 1 : 1;
  const lastUsedMonth = bajaMonth - 1;
  const usedMonths = Math.max(0, lastUsedMonth - startM + 1);
  const monthsBeforeYear = asset.fechaAdquisicion
    ? Math.max(0, (ejercicio - acqYear) * 12 - acqMonth)
    : Math.max(0, Math.floor(asset.mesesDepreciadosPrevios));
  const usedBaseCents: number[] = [];
  for (let m = startM; m <= lastUsedMonth; m += 1) {
    const { monthCents: baseCents } = depreciationForMonth(fiscalMoiCents, annualRate, monthsBeforeYear + usedBaseCents.length);
    if (baseCents > 0) usedBaseCents.push(baseCents);
  }
  const totalDepMonths = monthsBeforeYear + usedBaseCents.length;
  const accumNominalCents = accumulatedDepreciationCents(fiscalMoiCents, annualRate, totalDepMonths);
  return {
    startM,
    lastUsedMonth,
    usedMonths,
    usedBaseCents,
    pendingNominalCents: Math.max(0, fiscalMoiCents - accumNominalCents)
  };
}
