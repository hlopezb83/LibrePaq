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

export function resolveAnnualFiscalMoiCents(asset: FaRecord, moiCents: number): number {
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

export function monthFiscalBaseDepCents(
  fiscalMoiCents: number,
  annualRate: number,
  priorMonths: number
): number {
  const priorAccum =
    priorMonths > 0 ? Math.min(fiscalMoiCents, Math.round((fiscalMoiCents * annualRate * priorMonths) / 12)) : 0;
  const totalAtNext = Math.min(fiscalMoiCents, Math.round((fiscalMoiCents * annualRate * (priorMonths + 1)) / 12));
  const remaining = Math.max(0, fiscalMoiCents - priorAccum);
  return Math.min(Math.max(0, totalAtNext - priorAccum), remaining);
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
    const baseCents = monthFiscalBaseDepCents(fiscalMoiCents, annualRate, monthsBeforeYear + usedBaseCents.length);
    if (baseCents > 0) usedBaseCents.push(baseCents);
  }
  const totalDepMonths = monthsBeforeYear + usedBaseCents.length;
  const accumNominalCents =
    totalDepMonths > 0
      ? Math.min(fiscalMoiCents, Math.round((fiscalMoiCents * annualRate * totalDepMonths) / 12))
      : 0;
  return {
    startM,
    lastUsedMonth,
    usedMonths,
    usedBaseCents,
    pendingNominalCents: Math.max(0, fiscalMoiCents - accumNominalCents)
  };
}
