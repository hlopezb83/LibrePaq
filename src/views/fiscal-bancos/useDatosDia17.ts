import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { annualTaxClient } from '../../lib/annual-tax-client';
import { apiClient } from '../../lib/api-client';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { toCents } from '../../shared/accounting-engine';
import { parseCalendarDate } from '../../shared/date-utils';
import { isTaxProvisionPoliza } from '../../shared/engine/tax-provision-detect.helper';

interface UsePapelDia17Params {
  companyId: string;
  year: number;
  period: number;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onFeedback: (msg: string, type?: 'success' | 'error') => void;
}

export interface Dia17DraftParams {
  coefUtilidad: string;
  perdidasAmortizar: string;
  pagosPrevios: string;
  ivaSaldoFavor: string;
  ivaRetEnteradoAnt: string;
  tcCierreUsd: string;
  ptuPagadaEjercicio: string;
}

const EMPTY_DRAFT_PARAMS: Dia17DraftParams = {
  coefUtilidad: '0',
  perdidasAmortizar: '0',
  pagosPrevios: '0',
  ivaSaldoFavor: '0',
  ivaRetEnteradoAnt: '0',
  tcCierreUsd: '0',
  ptuPagadaEjercicio: '0'
};

export function useDatosDia17({
  companyId,
  year,
  period,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  onFeedback
}: UsePapelDia17Params) {
  const isWriteLocked = isPeriodLocked || isReadOnlyClient;
  const lockMsg = isReadOnlyClient
    ? 'Modo solo lectura: no es posible modificar parámetros fiscales ni generar pólizas.'
    : 'Periodo fiscal bloqueado ante el SAT.';
  const queryClient = useQueryClient();

  const {
    data: workpaper,
    isLoading: loadingWp,
    isError: isErrorWp,
    error: errorWp,
    refetch: refetchWp
  } = useQuery({
    queryKey: ['fiscal-workpaper', companyId, year, period],
    queryFn: () => apiClient.getFiscalWorkpaper(companyId, year, period),
    enabled: Boolean(companyId)
  });

  const { data: periodPolizas = [] } = useQuery({
    queryKey: ['polizas', companyId, year, period],
    queryFn: () => apiClient.getPolizas(companyId, year, period),
    enabled: Boolean(companyId)
  });

  const { data: companyCfdis = [] } = useQuery({
    queryKey: ['cfdis', companyId],
    queryFn: () => (apiClient.getCfdis ? apiClient.getCfdis(companyId) : Promise.resolve([])),
    enabled: Boolean(companyId)
  });

  const { data: fiscalLosses = [] } = useQuery({
    queryKey: ['annual-tax-losses', companyId],
    queryFn: () => annualTaxClient.listFiscalLosses(companyId),
    enabled: Boolean(companyId)
  });

  const unpostedPaidCfdisCount = companyCfdis.filter((c) => {
    if (c.statusSat === 'CANCELADO' || c.tipoComprobante === 'T' || c.polizaId) return false;
    if (c.metodoPago === 'PPD' && c.tipoComprobante !== 'P') return false;
    if (c.tipoComprobante !== 'P' && toCents(c.total) <= 0) return false;
    const effDate = (c.tipoComprobante === 'P' || c.tipoComprobante === 'N') && c.fechaPago ? c.fechaPago : c.fecha;
    const cal = parseCalendarDate(effDate, year, period);
    return cal.year === year && cal.month === period;
  }).length;

  const existingProvisionPoliza =
    periodPolizas.find((p) => isTaxProvisionPoliza(p, period)) ?? null;
  const existingExchangePoliza =
    periodPolizas.find((p) => {
      const c = p.concepto.toUpperCase();
      return (
        c.includes('FLUCTUACIÓN CAMBIARIA') ||
        c.includes('FLUCTUACION CAMBIARIA') ||
        p.movements.some((m) => (m.referencia || '').toUpperCase().startsWith('TC-DOF-'))
      );
    }) ?? null;

  const [draftParams, setDraftParams] = useState<Dia17DraftParams>(EMPTY_DRAFT_PARAMS);

  const { copiedKey, copy: copySatDyp } = useCopyToClipboard<'sat-dyp'>(2500);
  const copiedSatDyp = copiedKey === 'sat-dyp';

  const syncFromWorkpaper = useCallback(() => {
    if (
      !workpaper?.parameters ||
      workpaper.company.id !== companyId ||
      workpaper.ejercicio !== year ||
      workpaper.periodo !== period
    ) {
      setDraftParams(EMPTY_DRAFT_PARAMS);
      return;
    }
    const p = workpaper.parameters;
    setDraftParams({
      coefUtilidad: String(p.coeficienteUtilidad),
      perdidasAmortizar: String(p.perdidasFiscalesPendientes),
      pagosPrevios: String(p.pagosProvisionalesAnteriores ?? 0),
      ivaSaldoFavor: String(p.saldoFavorIvaAnterior),
      ivaRetEnteradoAnt: String(p.ivaRetenidoEnteradoMesAnterior ?? 0),
      tcCierreUsd: String(p.tipoCambioDofCierre),
      ptuPagadaEjercicio: String(p.ptuPagadaEjercicio ?? 0)
    });
  }, [companyId, period, workpaper, year]);

  useEffect(() => {
    setDraftParams(EMPTY_DRAFT_PARAMS);
  }, [companyId, year, period]);

  useEffect(() => {
    syncFromWorkpaper();
  }, [syncFromWorkpaper]);

  return {
    companyId, year, period, onFeedback, isWriteLocked, lockMsg, queryClient, workpaper,
    loadingWp, isErrorWp, errorWp, refetchWp, fiscalLosses, unpostedPaidCfdisCount,
    existingProvisionPoliza, existingExchangePoliza, draftParams, setDraftParams, copySatDyp,
    copiedSatDyp, syncFromWorkpaper
  };
}
