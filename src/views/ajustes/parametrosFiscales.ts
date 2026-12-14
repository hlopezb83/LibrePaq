import { useSyncExternalStore } from 'react';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';

import type { FiscalParamsDraft, FiscalSavedParams } from './useAjustesFiscalParams';

function createSharedPeriodDraftStore() {
  const draftStore = new Map<string, string>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const l of listeners) l();
  };
  const getKey = (companyId: string, year: number, period: number) => `${companyId}:${year}-${period}`;
  const getDraft = (companyId: string, year: number, period: number, fallback = 0) =>
    draftStore.get(getKey(companyId, year, period)) ?? String(fallback);
  const setDraft = (companyId: string, year: number, period: number, value: string) => {
    const key = getKey(companyId, year, period);
    draftStore.set(key, value);
    notify();
  };
  const useDraft = (companyId: string, year: number, period: number, fallback = 0): [string, (v: string) => void] => {
    const key = getKey(companyId, year, period);
    const value = useSyncExternalStore(
      (cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
      () => draftStore.get(key) ?? String(fallback),
      () => String(fallback)
    );
    return [value, (v: string) => setDraft(companyId, year, period, v)];
  };
  return { draftStore, notify, getKey, getDraft, setDraft, useDraft };
}

const ptuChannel = createSharedPeriodDraftStore();
const ivaRetChannel = createSharedPeriodDraftStore();

export const getSharedPtuDraftKey = ptuChannel.getKey;
export const getSharedPtuDraft = ptuChannel.getDraft;
export const setSharedPtuDraft = ptuChannel.setDraft;
export const useSharedPtuDraft = ptuChannel.useDraft;
export const getSharedIvaRetDraft = ivaRetChannel.getDraft;
export const setSharedIvaRetDraft = ivaRetChannel.setDraft;
export const useSharedIvaRetDraft = ivaRetChannel.useDraft;

export function parseNonNegative(raw: string, maxDecimals = 4): number {
  return parseDecimalDraft(raw, maxDecimals);
}

export function sanitizeFiscalDecimalInput(raw: string, maxDecimals = 4): string {
  return sanitizeDecimalInput(raw, maxDecimals);
}

export const DEFAULT_FISCAL_SAVED_PARAMS: FiscalSavedParams = {
  coeficienteUtilidad: 0.1845,
  tipoCambioDofCierre: 0,
  perdidasFiscalesPendientes: 0,
  pagosProvisionalesAnteriores: 0,
  saldoFavorIvaAnterior: 0,
  ptuPagadaEjercicio: 0,
  ivaRetenidoEnteradoMesAnterior: 0
};

/**
 * Determina si el usuario editó algún campo respecto a los parámetros guardados
 * o respecto a los valores iniciales por defecto cuando aún no existen parámetros guardados.
 */
export function hasFiscalParamsUserEdits(
  draft: FiscalParamsDraft,
  savedParams: FiscalSavedParams | null | undefined
): boolean {
  const baseline = savedParams ?? DEFAULT_FISCAL_SAVED_PARAMS;
  return (
    parseNonNegative(draft.coefUtilidad) !== baseline.coeficienteUtilidad ||
    parseNonNegative(draft.tcDof) !== baseline.tipoCambioDofCierre ||
    parseNonNegative(draft.perdidasAnt) !== baseline.perdidasFiscalesPendientes ||
    parseNonNegative(draft.pagosAnt) !== baseline.pagosProvisionalesAnteriores ||
    parseNonNegative(draft.saldoIvaAnt) !== baseline.saldoFavorIvaAnterior ||
    (draft.ptuPagada !== undefined &&
      parseNonNegative(draft.ptuPagada) !== (baseline.ptuPagadaEjercicio ?? 0)) ||
    (draft.ivaRetEnteradoAnt !== undefined &&
      parseNonNegative(draft.ivaRetEnteradoAnt) !== (baseline.ivaRetenidoEnteradoMesAnterior ?? 0))
  );
}

/**
 * Determina si se puede guardar la configuración fiscal:
 * devuelve `true` cuando no existen parámetros guardados (`!savedParams`, alta inicial)
 * o cuando el usuario realizó ediciones reales respecto a `savedParams`.
 */
export function isFiscalParamsDirty(
  draft: FiscalParamsDraft,
  savedParams: FiscalSavedParams | null | undefined
): boolean {
  if (!savedParams) return true;
  return hasFiscalParamsUserEdits(draft, savedParams);
}
