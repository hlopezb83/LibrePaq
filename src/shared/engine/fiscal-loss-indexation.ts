import type { CustomInpcEntry, TaxParametersRecord } from '../types';
import type { FiscalLossCarryforward } from '../types/fiscal-annual.types';
import { calculateInpcFactor, getLatestPublishedInpc, getOfficialInpc } from '../sat-inpc-catalog';
import { fromCents, toCents } from './invariants-and-math';

export type FiscalLossUpdateInput = Pick<
  FiscalLossCarryforward,
  'lossYear' | 'remainingAmount' | 'inpcFirstUpdateMonth' | 'inpcLastApplied'
>;

export type CustomInpcLossInput = ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>;

/**
 * Actualiza pérdidas fiscales pendientes de amortizar conforme al Art. 57 LISR
 * usando el factor de actualización INPC (truncado a 4 decimales, piso 1.0000),
 * regla de dos pasos cuando aplica `inpcFirstUpdateMonth` (mes 1..12) y caducidad de 10 años.
 */
export function computeUpdatedFiscalLossesCents(
  losses: readonly FiscalLossUpdateInput[],
  inpcTarget: number,
  ejercicio?: number,
  customInpcEntries?: CustomInpcLossInput
): number {
  let totalUpdatedCents = 0;

  for (const loss of losses) {
    const remainingCents = Math.max(0, toCents(loss.remainingAmount));
    if (remainingCents <= 0) continue;
    if (ejercicio !== undefined && ejercicio - loss.lossYear > 10) continue;

    if (loss.inpcLastApplied && loss.inpcLastApplied > 0) {
      const factor = calculateInpcFactor(loss.inpcLastApplied, inpcTarget);
      totalUpdatedCents += Math.round(remainingCents * factor);
      continue;
    }

    const rawFirstMonth = loss.inpcFirstUpdateMonth;
    const hasFirstMonth =
      rawFirstMonth !== undefined &&
      rawFirstMonth !== null &&
      rawFirstMonth >= 1 &&
      rawFirstMonth <= 12;

    if (hasFirstMonth) {
      const firstMonth = Math.trunc(rawFirstMonth);
      const inpcFirst = getOfficialInpc(loss.lossYear, firstMonth, customInpcEntries);
      const inpcDec = getOfficialInpc(loss.lossYear, 12, customInpcEntries);
      if (inpcFirst && inpcDec) {
        const factor1 = calculateInpcFactor(inpcFirst, inpcDec);
        const step1Cents = Math.round(remainingCents * factor1);
        const factor2 = calculateInpcFactor(inpcDec, inpcTarget);
        totalUpdatedCents += Math.round(step1Cents * factor2);
        continue;
      }
      const fallbackBase = inpcDec ?? inpcFirst ?? getLatestPublishedInpc(customInpcEntries);
      totalUpdatedCents += Math.round(remainingCents * calculateInpcFactor(fallbackBase, inpcTarget));
      continue;
    }

    const inpcBase =
      getOfficialInpc(loss.lossYear, 12, customInpcEntries) ??
      getLatestPublishedInpc(customInpcEntries);
    totalUpdatedCents += Math.round(remainingCents * calculateInpcFactor(inpcBase, inpcTarget));
  }

  return totalUpdatedCents;
}

/**
 * CR-06 (Art. 57 LISR) + AL-03: actualiza pérdidas fiscales pendientes con INPC de cierre anterior (P01..P06)
 * o junio del ejercicio (P07..P13). Si `!parameters.overridePerdidasFiscales`, permite que P07-P12
 * actualicen pérdidas con INPC de junio aunque se hayan guardado parámetros en P01-P06.
 */
export function applyInpcFiscalLossesIfUnset(
  parameters: TaxParametersRecord,
  losses: readonly FiscalLossUpdateInput[],
  ejercicio: number,
  periodo: number,
  customInpcEntries?: CustomInpcLossInput
): TaxParametersRecord {
  if (losses.length === 0 || parameters.overridePerdidasFiscales) {
    return parameters;
  }
  if (periodo < 7 && toCents(parameters.perdidasFiscalesPendientes) > 0) {
    return parameters;
  }
  const targetRef = periodo >= 7 ? { year: ejercicio, month: 6 } : { year: ejercicio - 1, month: 12 };
  const inpcTarget =
    getOfficialInpc(targetRef.year, targetRef.month, customInpcEntries) ??
    getLatestPublishedInpc(customInpcEntries);
  const updatedCents = computeUpdatedFiscalLossesCents(losses, inpcTarget, ejercicio, customInpcEntries);
  return updatedCents > 0
    ? { ...parameters, perdidasFiscalesPendientes: fromCents(updatedCents) }
    : parameters;
}
