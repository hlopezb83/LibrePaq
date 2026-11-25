import type { CfdiDocument, Company, CustomInpcEntry } from '../types';
import type { FixedAssetRecord as FaRecord } from '../types/fiscal.types';
import { parseCalendarDate } from '../date-utils';
import { calculateInpcFactor, getInpcMedioPeriodo } from '../sat-inpc-catalog';
import { collectXmlDeductedUuids } from './fiscal-trial-balance-assets.helper';
import { fromCents, toCents } from './invariants-and-math';

const LISR_ART36_AUTO_COMBUSTION_CAP_CENTS = 17_500_000;
const LISR_ART36_AUTO_ELECTRICO_CAP_CENTS = 25_000_000;

function resolveAnnualFiscalMoiCents(asset: FaRecord, moiCents: number): number {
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

function monthFiscalBaseDepCents(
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

/**
 * Suma la deducción fiscal anual actualizada de inversiones (Art. 31 LISR):
 * - Activos vigentes: meses de uso en `ejercicio` con INPC de mitad de periodo (soporta `custom_inpc_entries`).
 * - `TOTALMENTE_DEPRECIADO`: concluye meses restantes sin off-by-one en año de adquisición o cierre.
 * - Regímenes de flujo (PM RESICO / PF Art. 152): xmlDeductedUuids excluye activos con CFDI ya deducido al 100%.
 * - `BAJA`: meses completos previos a `baja.month` con `medioMonth` en `[startM .. baja.month - 1]`
 *   más el saldo pendiente por deducir actualizado (Art. 31 sexto párrafo LISR).
 */
export function computeAnnualFixedAssetFiscalDeduction(
  assets: readonly FaRecord[],
  ejercicio: number,
  customInpcEntries?: ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>,
  xmlDeductedUuids?: ReadonlySet<string>
): number {
  let totalCents = 0;
  for (const asset of assets) {
    const assetUuid = (asset.cfdiUuid || '').trim().toUpperCase();
    if (assetUuid && xmlDeductedUuids?.has(assetUuid)) continue;
    const acq = parseCalendarDate(asset.fechaAdquisicion || `${ejercicio}-01-01`, ejercicio, 1);
    if (acq.year > ejercicio) continue;
    const moiCents = Math.max(0, toCents(asset.montoOriginalInversion));
    const fiscalMoiCents = resolveAnnualFiscalMoiCents(asset, moiCents);
    const annualRate = Math.max(0, Math.min(100, asset.tasaAnualPct)) / 100;
    const inpcAdq = asset.inpcAdquisicion > 0 ? asset.inpcAdquisicion : 1;

    if (asset.estatus === 'BAJA') {
      if (!asset.fechaBaja) continue;
      const baja = parseCalendarDate(asset.fechaBaja, ejercicio, 1);
      if (baja.year < ejercicio) continue;
      if (baja.year === ejercicio) {
        const startM = acq.year === ejercicio ? acq.month + 1 : 1;
        const lastUsedMonth = baja.month - 1;
        const usedMonths = Math.max(0, lastUsedMonth - startM + 1);
        const medioMonth =
          usedMonths > 0
            ? Math.min(lastUsedMonth, Math.max(startM, startM - 1 + Math.floor(usedMonths / 2)))
            : 1;
        const inpcMedio = getInpcMedioPeriodo(ejercicio, medioMonth, customInpcEntries);
        const factor = calculateInpcFactor(inpcAdq, inpcMedio);
        const monthsBeforeYear = asset.fechaAdquisicion
          ? Math.max(0, (ejercicio - acq.year) * 12 - acq.month)
          : Math.max(0, Math.floor(asset.mesesDepreciadosPrevios));
        let extraMonths = 0;
        for (let m = startM; m <= lastUsedMonth; m += 1) {
          const baseCents = monthFiscalBaseDepCents(fiscalMoiCents, annualRate, monthsBeforeYear + extraMonths);
          if (baseCents > 0) {
            totalCents += Math.round(baseCents * factor);
            extraMonths += 1;
          }
        }
        const totalDepMonths = monthsBeforeYear + extraMonths;
        const accumNominalCents =
          totalDepMonths > 0
            ? Math.min(fiscalMoiCents, Math.round((fiscalMoiCents * annualRate * totalDepMonths) / 12))
            : 0;
        const pendingNominalCents = Math.max(0, fiscalMoiCents - accumNominalCents);
        if (pendingNominalCents > 0) {
          totalCents += Math.round(pendingNominalCents * factor);
        }
        continue;
      }
    }

    const activeMedioMonth =
      acq.year === ejercicio ? Math.min(12, Math.max(1, acq.month + Math.floor((12 - acq.month) / 2))) : 6;
    const activeFactor = calculateInpcFactor(inpcAdq, getInpcMedioPeriodo(ejercicio, activeMedioMonth, customInpcEntries));

    if (asset.estatus === 'TOTALMENTE_DEPRECIADO') {
      const totalLifeMonths = asset.tasaAnualPct > 0 ? Math.ceil((100 / asset.tasaAnualPct) * 12) : 0;
      const depTotalMonths = Math.min(totalLifeMonths, Math.max(0, Math.floor(asset.mesesDepreciadosPrevios || totalLifeMonths)));
      const monthsBeforeYear = Math.max(0, (ejercicio - acq.year) * 12 - acq.month);
      const monthsInYear = Math.max(0, Math.min(12, depTotalMonths - monthsBeforeYear));
      const startMonth = acq.year === ejercicio ? acq.month + 1 : 1;
      for (let i = 0; i < monthsInYear; i += 1) {
        const period = startMonth + i;
        if (period > 12) break;
        const baseCents = monthFiscalBaseDepCents(fiscalMoiCents, annualRate, monthsBeforeYear + i);
        if (baseCents > 0) totalCents += Math.round(baseCents * activeFactor);
      }
      continue;
    }

    const monthsBeforeYear = asset.fechaAdquisicion
      ? Math.max(0, (ejercicio - acq.year) * 12 - acq.month)
      : Math.max(0, Math.floor(asset.mesesDepreciadosPrevios));
    let extraMonths = 0;
    for (let m = 1; m <= 12; m += 1) {
      if (asset.fechaAdquisicion && acq.year === ejercicio && acq.month >= m) continue;
      const baseCents = monthFiscalBaseDepCents(fiscalMoiCents, annualRate, monthsBeforeYear + extraMonths);
      if (baseCents > 0) {
        totalCents += Math.round(baseCents * activeFactor);
        extraMonths += 1;
      }
    }
  }
  return fromCents(totalCents);
}

/**
 * UUIDs de CFDIs de gasto ya deducidos al 100% en regímenes de flujo (PM RESICO 626 / PF Art. 152).
 * Devuelve undefined en PM General y RESICO PF para no alterar la depreciación fiscal (Ronda 16 · P1-01).
 */
export function resolveAnnualXmlDeductedUuids(
  company: Pick<Company, 'regimenFiscal' | 'rfc'>,
  cfdis: readonly CfdiDocument[] | undefined,
  ejercicio: number
): Set<string> | undefined {
  if (!cfdis || cfdis.length === 0) return undefined;
  const regimen = (company.regimenFiscal || '601').slice(0, 3);
  const isPf = company.rfc.trim().length === 13;
  const esResico = regimen === '626';
  if (esResico && isPf) return undefined;
  if (!esResico && !isPf) return undefined;
  return collectXmlDeductedUuids(cfdis, ejercicio, 12);
}
