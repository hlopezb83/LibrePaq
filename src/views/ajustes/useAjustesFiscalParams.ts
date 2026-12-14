import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { ToastContextType } from '../../context/ToastContext';
import { setSharedPtuDraft, useSharedPtuDraft, setSharedIvaRetDraft, useSharedIvaRetDraft, parseNonNegative, hasFiscalParamsUserEdits, isFiscalParamsDirty } from './parametrosFiscales';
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

  const [coefUtilidad, setCoefUtilidad] = useState<string>('0.1845');
  const [tcDof, setTcDof] = useState<string>('0');
  const [perdidasAnt, setPerdidasAnt] = useState<string>('0');
  const [pagosAnt, setPagosAnt] = useState<string>('0');
  const [saldoIvaAnt, setSaldoIvaAnt] = useState<string>('0');
  const [ptuPagada, setPtuPagada] = useSharedPtuDraft(activeCompanyId, currentYear, currentPeriod, 0);
  const [ivaRetEnteradoAnt, setIvaRetEnteradoAnt] = useSharedIvaRetDraft(activeCompanyId, currentYear, currentPeriod, 0);


  React.useEffect(() => {
    setCoefUtilidad('0.1845');
    setTcDof('0');
    setPerdidasAnt('0');
    setPagosAnt('0');
    setSaldoIvaAnt('0');
    setSharedPtuDraft(activeCompanyId, currentYear, currentPeriod, '0');
    setSharedIvaRetDraft(activeCompanyId, currentYear, currentPeriod, '0');
  }, [activeCompanyId, currentYear, currentPeriod]);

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
    setPtuPagada,
    ivaRetEnteradoAnt,
    setIvaRetEnteradoAnt,
    isFiscalDirty,
    canSaveFiscalParams,
    resetFiscalForm,
    saveFiscalParamsMutation
  };
}
