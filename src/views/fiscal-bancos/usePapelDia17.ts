import { useCallback, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { annualTaxClient } from '../../lib/annual-tax-client';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { parseCalendarDate } from '../../shared/date-utils';
import {
  computeAvailableLossCarryforwardCents,
  computeDia17LossDiscrepancy
} from '../../shared/engine/dia17-annual-sync';
import { formatSatDypWorkpaperText } from '../../shared/engine/sat-dyp-formatter';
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

export function sanitizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  const dotIdx = cleaned.indexOf('.');
  if (dotIdx === -1) return cleaned;
  return cleaned.slice(0, dotIdx + 1) + cleaned.slice(dotIdx + 1).replace(/\./g, '');
}

export function parseDraftNumber(raw: string, max?: number): number {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '.') return 0;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) return 0;
  return max !== undefined ? Math.min(n, max) : n;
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

export function usePapelDia17({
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

  const updateDraftField = (field: keyof Dia17DraftParams, raw: string) => {
    setDraftParams((prev) => ({ ...prev, [field]: sanitizeDecimalInput(raw) }));
  };

  const normalizeDraftField = (field: keyof Dia17DraftParams, max?: number) => {
    setDraftParams((prev) => ({
      ...prev,
      [field]: String(parseDraftNumber(prev[field], max))
    }));
  };

  const parsedCoef = parseDraftNumber(draftParams.coefUtilidad);
  const parsedPerdidas = parseDraftNumber(draftParams.perdidasAmortizar);
  const availableLossesCents = computeAvailableLossCarryforwardCents(fiscalLosses);
  const lossSync = computeDia17LossDiscrepancy(toCents(parsedPerdidas), availableLossesCents);
  const applySuggestedLosses = () => {
    setDraftParams((prev) => ({
      ...prev,
      perdidasAmortizar: String(fromCents(lossSync.suggestedCents))
    }));
  };
  const parsedPagosPrevios = parseDraftNumber(draftParams.pagosPrevios);
  const parsedIvaFavor = parseDraftNumber(draftParams.ivaSaldoFavor);
  const parsedIvaRetEnterado = parseDraftNumber(draftParams.ivaRetEnteradoAnt);
  const parsedTcUsd = parseDraftNumber(draftParams.tcCierreUsd);
  const parsedPtuPagada = parseDraftNumber(draftParams.ptuPagadaEjercicio);

  const coefError =
    parsedCoef > 1
      ? 'El coeficiente de utilidad no puede ser mayor a 1.0000 (Art. 14 LISR).'
      : undefined;
  const hasUsdBalance = (workpaper?.fluctuacionCambiaria.saldoMonedaExtranjeraUsd ?? 0) !== 0;
  const tcUsdError =
    hasUsdBalance && parsedTcUsd <= 0
      ? 'Captura un Tipo de Cambio DOF mayor a 0 para valuar el saldo USD.'
      : undefined;
  const hasValidationError = Boolean(coefError || tcUsdError);

  const hasUnsavedParams = Boolean(
    workpaper?.parameters &&
      (parsedCoef !== workpaper.parameters.coeficienteUtilidad ||
        parsedPerdidas !== workpaper.parameters.perdidasFiscalesPendientes ||
        parsedPagosPrevios !== (workpaper.parameters.pagosProvisionalesAnteriores ?? 0) ||
        parsedIvaFavor !== workpaper.parameters.saldoFavorIvaAnterior ||
        parsedIvaRetEnterado !== (workpaper.parameters.ivaRetenidoEnteradoMesAnterior ?? 0) ||
        parsedTcUsd !== workpaper.parameters.tipoCambioDofCierre ||
        parsedPtuPagada !== (workpaper.parameters.ptuPagadaEjercicio ?? 0))
  );

  const handleCopySatDyp = () => {
    if (!workpaper || hasUnsavedParams) return;
    void copySatDyp(formatSatDypWorkpaperText(workpaper, year, period), 'sat-dyp').then((ok) => {
      if (ok) {
        onFeedback(
          '¡Cédula fiscal copiada al portapapeles en formato ordenado para el portal SAT DyP!'
        );
      }
    });
  };

  const saveTaxParamsMutation = useMutation({
    mutationFn: () => {
      if (isWriteLocked) throw new Error(lockMsg);
      if (hasValidationError) throw new Error(coefError || tcUsdError || 'Revisa los parámetros fiscales.');
      const origParams = workpaper?.parameters;
      const perdidasChanged = origParams ? parsedPerdidas !== origParams.perdidasFiscalesPendientes : false;
      const ivaRetChanged = origParams ? parsedIvaRetEnterado !== (origParams.ivaRetenidoEnteradoMesAnterior ?? 0) : false;
      const normalized: Dia17DraftParams = {
        coefUtilidad: String(parsedCoef),
        perdidasAmortizar: String(parsedPerdidas),
        pagosPrevios: String(parsedPagosPrevios),
        ivaSaldoFavor: String(parsedIvaFavor),
        ivaRetEnteradoAnt: String(parsedIvaRetEnterado),
        tcCierreUsd: String(parsedTcUsd),
        ptuPagadaEjercicio: String(parsedPtuPagada)
      };
      setDraftParams(normalized);
      return apiClient.saveTaxParameters({
        companyId,
        ejercicio: year,
        periodo: period,
        coeficienteUtilidad: parsedCoef,
        perdidasFiscalesPendientes: parsedPerdidas,
        pagosProvisionalesAnteriores: parsedPagosPrevios,
        saldoFavorIvaAnterior: parsedIvaFavor,
        ivaRetenidoEnteradoMesAnterior: parsedIvaRetEnterado,
        overrideIvaRetenidoEnterado: ivaRetChanged ? true : Boolean(origParams?.overrideIvaRetenidoEnterado),
        overridePerdidasFiscales: perdidasChanged ? true : Boolean(origParams?.overridePerdidasFiscales),
        tipoCambioDofCierre: parsedTcUsd,
        ptuPagadaEjercicio: parsedPtuPagada
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['fiscal-workpaper', companyId, year] });
      void queryClient.invalidateQueries({ queryKey: ['annual-tax', companyId, year] });
      onFeedback('Parámetros fiscales del mes actualizados y cédula Día 17 recalculada.');
    },
    onError: (err: Error) => {
      onFeedback(toFriendlyErrorMessage(err, 'No se pudieron guardar los parámetros fiscales.'), 'error');
    }
  });

  const genTaxProvisionMutation = useMutation({
    mutationFn: () => {
      if (isWriteLocked) throw new Error(lockMsg);
      return apiClient.generateTaxProvisionPoliza(companyId, year, period);
    },
    onSuccess: () => {
      invalidateAccountingQueries(
        queryClient,
        ['polizas', 'accounts', 'account-ledger', 'reports', 'dashboard', 'auxiliares-diario', 'sat-xml'],
        companyId
      );
      void queryClient.invalidateQueries({ queryKey: ['fiscal-workpaper', companyId, year] });
      void queryClient.invalidateQueries({ queryKey: ['annual-tax', companyId, year] });
      onFeedback('¡Póliza de Provisión Mensual de ISR e IVA generada y aplicada en el Libro Diario!');
    },
    onError: (err: Error) => {
      onFeedback(toFriendlyErrorMessage(err, 'No se pudo generar la provisión de impuestos.'), 'error');
    }
  });

  const genExchangePolizaMutation = useMutation({
    mutationFn: () => {
      if (isWriteLocked) throw new Error(lockMsg);
      return apiClient.generateExchangePoliza(companyId, year, period);
    },
    onSuccess: () => {
      invalidateAccountingQueries(
        queryClient,
        ['polizas', 'accounts', 'account-ledger', 'reports', 'dashboard', 'auxiliares-diario', 'sat-xml'],
        companyId
      );
      void queryClient.invalidateQueries({ queryKey: ['fiscal-workpaper', companyId, year] });
      void queryClient.invalidateQueries({ queryKey: ['annual-tax', companyId, year] });
      onFeedback('¡Póliza de Fluctuación Cambiaria USD (Art. 8 CFF / NIF B-15) generada y aplicada en libros!');
    },
    onError: (err: Error) => {
      onFeedback(toFriendlyErrorMessage(err, 'No se pudo generar la póliza de fluctuación cambiaria.'), 'error');
    }
  });

  return {
    workpaper,
    loadingWp,
    isErrorWp,
    errorWp,
    refetchWp,
    draftParams,
    updateDraftField,
    normalizeDraftField,
    hasUnsavedParams,
    coefError,
    tcUsdError,
    hasValidationError,
    existingProvisionPoliza,
    existingExchangePoliza,
    unpostedPaidCfdisCount,
    lossSync,
    applySuggestedLosses,
    resetTaxParams: syncFromWorkpaper,
    copiedSatDyp,
    handleCopySatDyp,
    saveTaxParamsMutation,
    genTaxProvisionMutation,
    genExchangePolizaMutation
  };
}
