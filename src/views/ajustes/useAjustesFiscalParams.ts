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
  ivaRetEnteradoAnt?: string;
}

export interface FiscalSavedParams {
  coeficienteUtilidad: number;
  tipoCambioDofCierre: number;
  perdidasFiscalesPendientes: number;
  pagosProvisionalesAnteriores: number;
  saldoFavorIvaAnterior: number;
  ptuPagadaEjercicio?: number;
  ivaRetenidoEnteradoMesAnterior?: number;
}

function createSharedPeriodDraftStore() {
  const draftStore = new Map<string, string>();
  const setterStore = new Map<string, (v: string) => void>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const l of listeners) l();
  };
  const getKey = (companyId: string, year: number, period: number) => `${companyId}:${year}-${period}`;
  const getDraft = (companyId: string, year: number, period: number, fallback = 0) =>
    draftStore.get(getKey(companyId, year, period)) ?? String(fallback);
  const setDraft = (companyId: string, year: number, period: number, value: string) => {
    const key = getKey(companyId, year, period);
    setterStore.get(key)?.(value);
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
  return { draftStore, setterStore, notify, getKey, getDraft, setDraft, useDraft };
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
  const [ivaRetEnteradoAnt, setIvaRetEnteradoAnt] = useState<string>('0');

  const periodKey = getSharedPtuDraftKey(activeCompanyId, currentYear, currentPeriod);
  const syncSharedPtu = (val: string) => {
    ptuChannel.draftStore.set(periodKey, val);
    ptuChannel.notify();
  };
  const syncSharedIvaRet = (val: string) => {
    ivaRetChannel.draftStore.set(periodKey, val);
    ivaRetChannel.notify();
  };

  React.useEffect(() => {
    ptuChannel.setterStore.set(periodKey, setPtuPagada);
    ivaRetChannel.setterStore.set(periodKey, setIvaRetEnteradoAnt);
    return () => {
      ptuChannel.setterStore.delete(periodKey);
      ivaRetChannel.setterStore.delete(periodKey);
    };
  }, [periodKey]);

  React.useEffect(() => {
    setCoefUtilidad('0.1845');
    setTcDof('0');
    setPerdidasAnt('0');
    setPagosAnt('0');
    setSaldoIvaAnt('0');
    setPtuPagada('0');
    setIvaRetEnteradoAnt('0');
    syncSharedPtu('0');
    syncSharedIvaRet('0');
  }, [activeCompanyId]);

  React.useEffect(() => {
    if (fiscalWp?.parameters) {
      setCoefUtilidad(String(fiscalWp.parameters.coeficienteUtilidad));
      setTcDof(String(fiscalWp.parameters.tipoCambioDofCierre));
      setPerdidasAnt(String(fiscalWp.parameters.perdidasFiscalesPendientes));
      setPagosAnt(String(fiscalWp.parameters.pagosProvisionalesAnteriores));
      setSaldoIvaAnt(String(fiscalWp.parameters.saldoFavorIvaAnterior));
      const ptuStr = String(fiscalWp.parameters.ptuPagadaEjercicio ?? 0);
      const ivaRetStr = String(fiscalWp.parameters.ivaRetenidoEnteradoMesAnterior ?? 0);
      setPtuPagada(ptuStr);
      setIvaRetEnteradoAnt(ivaRetStr);
      syncSharedPtu(ptuStr);
      syncSharedIvaRet(ivaRetStr);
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
      const ivaRetNum = parseNonNegative(ivaRetEnteradoAnt);
      const origParams = fiscalWp?.parameters;
      const perdidasChanged = origParams ? perdidasNum !== origParams.perdidasFiscalesPendientes : false;
      const ivaRetChanged = origParams ? ivaRetNum !== (origParams.ivaRetenidoEnteradoMesAnterior ?? 0) : false;

      setCoefUtilidad(String(cuNum));
      setTcDof(String(tcNum));
      setPerdidasAnt(String(perdidasNum));
      setPagosAnt(String(pagosNum));
      setSaldoIvaAnt(String(ivaNum));
      setPtuPagada(String(ptuNum));
      setIvaRetEnteradoAnt(String(ivaRetNum));
      syncSharedPtu(String(ptuNum));
      syncSharedIvaRet(String(ivaRetNum));

      return apiClient.saveTaxParameters({
        companyId: activeCompanyId,
        ejercicio: currentYear,
        periodo: currentPeriod,
        coeficienteUtilidad: cuNum,
        tipoCambioDofCierre: tcNum,
        perdidasFiscalesPendientes: perdidasNum,
        pagosProvisionalesAnteriores: pagosNum,
        saldoFavorIvaAnterior: ivaNum,
        ptuPagadaEjercicio: ptuNum,
        ivaRetenidoEnteradoMesAnterior: ivaRetNum,
        overrideIvaRetenidoEnterado: ivaRetChanged ? true : Boolean(origParams?.overrideIvaRetenidoEnterado),
        overridePerdidasFiscales: perdidasChanged ? true : Boolean(origParams?.overridePerdidasFiscales)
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

  const draftSnapshot = { coefUtilidad, tcDof, perdidasAnt, pagosAnt, saldoIvaAnt, ptuPagada, ivaRetEnteradoAnt };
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
      setIvaRetEnteradoAnt('0');
      syncSharedPtu('0');
      syncSharedIvaRet('0');
      return;
    }
    setCoefUtilidad(String(fiscalWp.parameters.coeficienteUtilidad));
    setTcDof(String(fiscalWp.parameters.tipoCambioDofCierre));
    setPerdidasAnt(String(fiscalWp.parameters.perdidasFiscalesPendientes));
    setPagosAnt(String(fiscalWp.parameters.pagosProvisionalesAnteriores));
    setSaldoIvaAnt(String(fiscalWp.parameters.saldoFavorIvaAnterior));
    const ptuStr = String(fiscalWp.parameters.ptuPagadaEjercicio ?? 0);
    const ivaRetStr = String(fiscalWp.parameters.ivaRetenidoEnteradoMesAnterior ?? 0);
    setPtuPagada(ptuStr);
    setIvaRetEnteradoAnt(ivaRetStr);
    syncSharedPtu(ptuStr);
    syncSharedIvaRet(ivaRetStr);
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
    ivaRetEnteradoAnt,
    setIvaRetEnteradoAnt: (v: string) => {
      setIvaRetEnteradoAnt(v);
      syncSharedIvaRet(v);
    },
    isFiscalDirty,
    canSaveFiscalParams,
    resetFiscalForm,
    saveFiscalParamsMutation
  };
}
