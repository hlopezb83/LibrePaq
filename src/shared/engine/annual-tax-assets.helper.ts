import type { CfdiDocument, Company, CustomInpcEntry } from '../types';
import type { FixedAssetRecord as FaRecord } from '../types/fiscal.types';
import { parseCalendarDate } from '../date-utils';
import { calculateInpcFactor, getInpcMedioPeriodo } from '../sat-inpc-catalog';
import { collectXmlDeductedUuids } from './fiscal-trial-balance-assets.helper';
import { evaluateResicoPmInvestmentCap } from './fixed-assets.engine';
import { fromCents, toCents } from './invariants-and-math';
import { ART_34_MAX_RATES, annualDepreciationRate, resolveFiscalDepreciableMoiCents, depreciationForMonth, computeBajaPendingNominal } from './annual-asset-basis';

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
  xmlDeductedUuids?: ReadonlySet<string>,
  isResicoPm = false
): number {
  const resicoCapExceeded = isResicoPm && evaluateResicoPmInvestmentCap(assets, ejercicio).exceeded;
  let totalCents = 0;
  for (const asset of assets) {
    const assetUuid = (asset.cfdiUuid || '').trim().toUpperCase();
    if (assetUuid && xmlDeductedUuids?.has(assetUuid)) continue;
    const acq = parseCalendarDate(asset.fechaAdquisicion || `${ejercicio}-01-01`, ejercicio, 1);
    if (acq.year > ejercicio) continue;
    const moiCents = Math.max(0, toCents(asset.montoOriginalInversion));
    const fiscalMoiCents = resolveFiscalDepreciableMoiCents(asset, moiCents);
    const effectivePct =
      resicoCapExceeded && acq.year === ejercicio
        ? Math.min(asset.tasaAnualPct, ART_34_MAX_RATES[asset.categoria] ?? asset.tasaAnualPct)
        : asset.tasaAnualPct;
    const annualRate = annualDepreciationRate(effectivePct);
    const inpcAdq = asset.inpcAdquisicion > 0 ? asset.inpcAdquisicion : 1;

    if (asset.estatus === 'BAJA') {
      if (!asset.fechaBaja) continue;
      const baja = parseCalendarDate(asset.fechaBaja, ejercicio, 1);
      if (baja.year < ejercicio) continue;
      if (baja.year === ejercicio) {
        const detail = computeBajaPendingNominal(
          asset, ejercicio, fiscalMoiCents, annualRate, baja.month, acq.year, acq.month
        );
        const medioMonth =
          detail.usedMonths > 0
            ? Math.min(detail.lastUsedMonth, Math.max(detail.startM, detail.startM - 1 + Math.floor(detail.usedMonths / 2)))
            : 1;
        const inpcMedio = getInpcMedioPeriodo(ejercicio, medioMonth, customInpcEntries);
        const factor = calculateInpcFactor(inpcAdq, inpcMedio);
        for (const baseCents of detail.usedBaseCents) {
          totalCents += Math.round(baseCents * factor);
        }
        if (detail.pendingNominalCents > 0) {
          totalCents += Math.round(detail.pendingNominalCents * factor);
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
        const { monthCents: baseCents } = depreciationForMonth(fiscalMoiCents, annualRate, monthsBeforeYear + i);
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
      const { monthCents: baseCents } = depreciationForMonth(fiscalMoiCents, annualRate, monthsBeforeYear + extraMonths);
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

/**
 * Suma el valor neto contable nominal ya restado por la póliza de enajenación (`precioVenta > 0`)
 * para activos dados de `BAJA` en `ejercicio`, evitando doble deducción en PM 601 (INT-05).
 */
export function computeDisposedAssetsBookValueOffset(
  assets: readonly FaRecord[],
  ejercicio: number,
  xmlDeductedUuids?: ReadonlySet<string>
): number {
  let offsetCents = 0;
  for (const asset of assets) {
    const assetUuid = (asset.cfdiUuid || '').trim().toUpperCase();
    if (assetUuid && xmlDeductedUuids?.has(assetUuid)) continue;
    if (asset.estatus !== 'BAJA' || !asset.fechaBaja || (asset.precioVenta ?? 0) <= 0) continue;
    const acq = parseCalendarDate(asset.fechaAdquisicion || `${ejercicio}-01-01`, ejercicio, 1);
    if (acq.year > ejercicio) continue;
    const baja = parseCalendarDate(asset.fechaBaja, ejercicio, 1);
    if (baja.year !== ejercicio) continue;
    const moiCents = Math.max(0, toCents(asset.montoOriginalInversion));
    const fiscalMoiCents = resolveFiscalDepreciableMoiCents(asset, moiCents);
    const annualRate = annualDepreciationRate(asset.tasaAnualPct);
    const detail = computeBajaPendingNominal(
      asset, ejercicio, fiscalMoiCents, annualRate, baja.month, acq.year, acq.month
    );
    offsetCents += detail.pendingNominalCents;
  }
  return fromCents(offsetCents);
}
