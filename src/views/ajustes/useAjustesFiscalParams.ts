import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { ToastContextType } from '../../context/ToastContext';
import {
  DEFAULT_FISCAL_SAVED_PARAMS, useSharedPtuDraft, useSharedIvaRetDraft,
  parseNonNegative, hasFiscalParamsUserEdits, isFiscalParamsDirty
} from './parametrosFiscales';
export {
  getSharedPtuDraftKey, getSharedPtuDraft,
  setSharedPtuDraft, useSharedPtuDraft, getSharedIvaRetDraft, setSharedIvaRetDraft,
  useSharedIvaRetDraft, parseNonNegative, sanitizeFiscalDecimalInput,
  DEFAULT_FISCAL_SAVED_PARAMS, hasFiscalParamsUserEdits, isFiscalParamsDirty
} from './parametrosFiscales';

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

  const [coefUtilidad, setCoefUtilidad] = useState(String(DEFAULT_FISCAL_SAVED_PARAMS.coeficienteUtilidad));
  const [tcDof, setTcDof] = useState('0');
  const [perdidasAnt, setPerdidasAnt] = useState('0');
  const [pagosAnt, setPagosAnt] = useState('0');
  const [saldoIvaAnt, setSaldoIvaAnt] = useState('0');
  const [ptuPagada, setPtuPagada] = useSharedPtuDraft(activeCompanyId, currentYear, currentPeriod, 0);
  const [ivaRetEnteradoAnt, setIvaRetEnteradoAnt] = useSharedIvaRetDraft(activeCompanyId, currentYear, currentPeriod, 0);

  function applyParameters(params: FiscalSavedParams) {
    setCoefUtilidad(String(params.coeficienteUtilidad));
    setTcDof(String(params.tipoCambioDofCierre));
    setPerdidasAnt(String(params.perdidasFiscalesPendientes));
    setPagosAnt(String(params.pagosProvisionalesAnteriores));
    setSaldoIvaAnt(String(params.saldoFavorIvaAnterior));
    setPtuPagada(String(params.ptuPagadaEjercicio ?? 0));
    setIvaRetEnteradoAnt(String(params.ivaRetenidoEnteradoMesAnterior ?? 0));
  }

  React.useEffect(() => {
    applyParameters(DEFAULT_FISCAL_SAVED_PARAMS);
  }, [activeCompanyId, currentYear, currentPeriod]);

  React.useEffect(() => {
    if (fiscalWp?.parameters) applyParameters(fiscalWp.parameters);
  }, [fiscalWp]);

  const resetFiscalForm = () => applyParameters(fiscalWp?.parameters ?? DEFAULT_FISCAL_SAVED_PARAMS);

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
      const params = {
        coeficienteUtilidad: Math.min(1, parseNonNegative(coefUtilidad)),
        tipoCambioDofCierre: parseNonNegative(tcDof),
        perdidasFiscalesPendientes: parseNonNegative(perdidasAnt),
        pagosProvisionalesAnteriores: parseNonNegative(pagosAnt),
        saldoFavorIvaAnterior: parseNonNegative(saldoIvaAnt),
        ptuPagadaEjercicio: parseNonNegative(ptuPagada)
      };
      const saved = fiscalWp?.parameters;
      const lossesChanged = saved && params.perdidasFiscalesPendientes !== saved.perdidasFiscalesPendientes;

      // Ajustes comparte el borrador de IVA retenido con Día 17, pero no lo guarda.
      applyParameters({ ...params, ivaRetenidoEnteradoMesAnterior: parseNonNegative(ivaRetEnteradoAnt) });
      return apiClient.saveTaxParameters({
        companyId: activeCompanyId,
        ejercicio: currentYear,
        periodo: currentPeriod,
        ...params,
        overridePerdidasFiscales: lossesChanged || Boolean(saved?.overridePerdidasFiscales)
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
  const isFiscalDirty = !isErrorFiscalWp && hasFiscalParamsUserEdits(draftSnapshot, fiscalWp?.parameters);
  const canSaveFiscalParams = !isErrorFiscalWp && isFiscalParamsDirty(draftSnapshot, fiscalWp?.parameters);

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
    setPtuPagada,
    ivaRetEnteradoAnt,
    setIvaRetEnteradoAnt,
    isFiscalDirty,
    canSaveFiscalParams,
    resetFiscalForm,
    saveFiscalParamsMutation
  };
}
