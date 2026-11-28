import React, { useState, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { ToastContextType } from '../../context/ToastContext';

export interface FiscalParamsDraft {
  coefUtilidad: string;
  tcDof: string;
  perdidasAnt: string;
  pagosAnt: string;
  saldoIvaAnt: string;
  ptuPagada?: string;
}

export interface FiscalSavedParams {
  coeficienteUtilidad: number;
  tipoCambioDofCierre: number;
  perdidasFiscalesPendientes: number;
  pagosProvisionalesAnteriores: number;
  saldoFavorIvaAnterior: number;
  ptuPagadaEjercicio?: number;
}

const ptuDraftStore = new Map<string, string>();
const ptuSetterStore = new Map<string, (v: string) => void>();
const ptuListeners = new Set<() => void>();

function notifyPtuListeners() {
  for (const l of ptuListeners) l();
}

export function getSharedPtuDraftKey(companyId: string, year: number, period: number): string {
  return `${companyId}:${year}-${period}`;
}

export function getSharedPtuDraft(companyId: string, year: number, period: number, fallback = 0): string {
  return ptuDraftStore.get(getSharedPtuDraftKey(companyId, year, period)) ?? String(fallback);
}

export function setSharedPtuDraft(companyId: string, year: number, period: number, value: string): void {
  const key = getSharedPtuDraftKey(companyId, year, period);
  const setter = ptuSetterStore.get(key);
  if (setter) setter(value);
  ptuDraftStore.set(key, value);
  notifyPtuListeners();
}

export function useSharedPtuDraft(
  companyId: string,
  year: number,
  period: number,
  fallback = 0
): [string, (v: string) => void] {
  const key = getSharedPtuDraftKey(companyId, year, period);
  const value = useSyncExternalStore(
    (cb) => {
      ptuListeners.add(cb);
      return () => ptuListeners.delete(cb);
    },
    () => ptuDraftStore.get(key) ?? String(fallback),
    () => String(fallback)
  );
  const setValue = (v: string) => {
    const setter = ptuSetterStore.get(key);
    if (setter) setter(v);
    ptuDraftStore.set(key, v);
    notifyPtuListeners();
  };
  return [value, setValue];
}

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
  ptuPagadaEjercicio: 0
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
      parseNonNegative(draft.ptuPagada) !== (baseline.ptuPagadaEjercicio ?? 0))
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

export function useAjustesFiscalParams(
  activeCompanyId: string,
  currentYear: number,
  currentPeriod: number,
  canEditFiscalConfig: boolean,
  toast: ToastContextType
) {
  const queryClient = useQueryClient();
  const {
    data: fiscalWp,
    isLoading: isLoadingFiscalWp,
    isError: isErrorFiscalWp,
    refetch: refetchFiscalWp
  } = useQuery({
    queryKey: ['fiscal-workpaper', activeCompanyId, currentYear, currentPeriod],
    queryFn: () =>
      activeCompanyId
        ? apiClient.getFiscalWorkpaper(activeCompanyId, currentYear, currentPeriod)
        : null,
    enabled: Boolean(activeCompanyId)
  });

  const [coefUtilidad, setCoefUtilidad] = useState<string>('0.1845');
  const [tcDof, setTcDof] = useState<string>('0');
  const [perdidasAnt, setPerdidasAnt] = useState<string>('0');
  const [pagosAnt, setPagosAnt] = useState<string>('0');
  const [saldoIvaAnt, setSaldoIvaAnt] = useState<string>('0');
  const [ptuPagada, setPtuPagada] = useState<string>('0');

  const periodKey = getSharedPtuDraftKey(activeCompanyId, currentYear, currentPeriod);
  const syncSharedPtu = (val: string) => {
    ptuDraftStore.set(periodKey, val);
    notifyPtuListeners();
  };

  React.useEffect(() => {
    ptuSetterStore.set(periodKey, setPtuPagada);
    return () => {
      ptuSetterStore.delete(periodKey);
    };
  }, [periodKey]);

  React.useEffect(() => {
    setCoefUtilidad('0.1845');
    setTcDof('0');
    setPerdidasAnt('0');
    setPagosAnt('0');
    setSaldoIvaAnt('0');
    setPtuPagada('0');
    syncSharedPtu('0');
  }, [activeCompanyId]);

  React.useEffect(() => {
    if (fiscalWp?.parameters) {
      setCoefUtilidad(String(fiscalWp.parameters.coeficienteUtilidad));
      setTcDof(String(fiscalWp.parameters.tipoCambioDofCierre));
      setPerdidasAnt(String(fiscalWp.parameters.perdidasFiscalesPendientes));
      setPagosAnt(String(fiscalWp.parameters.pagosProvisionalesAnteriores));
      setSaldoIvaAnt(String(fiscalWp.parameters.saldoFavorIvaAnterior));
      const ptuStr = String(fiscalWp.parameters.ptuPagadaEjercicio ?? 0);
      setPtuPagada(ptuStr);
      syncSharedPtu(ptuStr);
    }
  }, [fiscalWp]);

  const saveFiscalParamsMutation = useMutation({
    mutationFn: () => {
      if (!canEditFiscalConfig) {
        throw new Error('Solo un Contador o Socio puede guardar los parámetros fiscales Día 17.');
      }
      if (isErrorFiscalWp) {
        throw new Error(
          'No se pudieron cargar los parámetros fiscales actuales. Reintenta antes de guardar para evitar sobrescribir datos.'
        );
      }
      const cuNum = Math.min(1, parseNonNegative(coefUtilidad));
      const tcNum = parseNonNegative(tcDof);
      const perdidasNum = parseNonNegative(perdidasAnt);
      const pagosNum = parseNonNegative(pagosAnt);
      const ivaNum = parseNonNegative(saldoIvaAnt);
      const ptuNum = parseNonNegative(ptuPagada);

      setCoefUtilidad(String(cuNum));
      setTcDof(String(tcNum));
      setPerdidasAnt(String(perdidasNum));
      setPagosAnt(String(pagosNum));
      setSaldoIvaAnt(String(ivaNum));
      setPtuPagada(String(ptuNum));
      syncSharedPtu(String(ptuNum));

      return apiClient.saveTaxParameters({
        companyId: activeCompanyId,
        ejercicio: currentYear,
        periodo: currentPeriod,
        coeficienteUtilidad: cuNum,
        tipoCambioDofCierre: tcNum,
        perdidasFiscalesPendientes: perdidasNum,
        pagosProvisionalesAnteriores: pagosNum,
        saldoFavorIvaAnterior: ivaNum,
        ptuPagadaEjercicio: ptuNum
      });
    },
    onSuccess: () => {
      toast.success('Parámetros fiscales Día 17 actualizados');
      void queryClient.invalidateQueries({ queryKey: ['fiscal-workpaper', activeCompanyId, currentYear] });
      void queryClient.invalidateQueries({ queryKey: ['annual-tax', activeCompanyId, currentYear] });
      void refetchFiscalWp();
    },
    onError: (err: unknown) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudieron guardar los parámetros fiscales.'));
    }
  });

  const draftSnapshot = { coefUtilidad, tcDof, perdidasAnt, pagosAnt, saldoIvaAnt, ptuPagada };
  const hasUserEdits = isErrorFiscalWp
    ? false
    : hasFiscalParamsUserEdits(draftSnapshot, fiscalWp?.parameters);
  const canSaveFiscalParams = isErrorFiscalWp
    ? false
    : isFiscalParamsDirty(draftSnapshot, fiscalWp?.parameters);
  const isFiscalDirty = hasUserEdits;

  const resetFiscalForm = () => {
    if (!fiscalWp?.parameters) {
      setCoefUtilidad('0.1845');
      setTcDof('0');
      setPerdidasAnt('0');
      setPagosAnt('0');
      setSaldoIvaAnt('0');
      setPtuPagada('0');
      syncSharedPtu('0');
      return;
    }
    setCoefUtilidad(String(fiscalWp.parameters.coeficienteUtilidad));
    setTcDof(String(fiscalWp.parameters.tipoCambioDofCierre));
    setPerdidasAnt(String(fiscalWp.parameters.perdidasFiscalesPendientes));
    setPagosAnt(String(fiscalWp.parameters.pagosProvisionalesAnteriores));
    setSaldoIvaAnt(String(fiscalWp.parameters.saldoFavorIvaAnterior));
    const ptuStr = String(fiscalWp.parameters.ptuPagadaEjercicio ?? 0);
    setPtuPagada(ptuStr);
    syncSharedPtu(ptuStr);
  };

  return {
    fiscalWp,
    isLoadingFiscalWp,
    isErrorFiscalWp,
    refetchFiscalWp,
    coefUtilidad,
    setCoefUtilidad,
    tcDof,
    setTcDof,
    perdidasAnt,
    setPerdidasAnt,
    pagosAnt,
    setPagosAnt,
    saldoIvaAnt,
    setSaldoIvaAnt,
    ptuPagada,
    setPtuPagada: (v: string) => {
      setPtuPagada(v);
      syncSharedPtu(v);
    },
    isFiscalDirty,
    canSaveFiscalParams,
    resetFiscalForm,
    saveFiscalParamsMutation
  };
}
