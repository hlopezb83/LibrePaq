import { useMutation } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { computeAvailableLossCarryforwardCents, computeDia17LossDiscrepancy } from '../../shared/engine/dia17-annual-sync';
import { formatSatDypWorkpaperText } from '../../shared/engine/sat-dyp-formatter';
import { parseDraftNumber, sanitizeDecimalInput } from '../../shared/number-input';
import { useDatosDia17 } from './useDatosDia17';
import type { Dia17DraftParams } from './useDatosDia17';
export type { Dia17DraftParams };
export { parseDraftNumber, sanitizeDecimalInput };

export function usePapelDia17(params: Parameters<typeof useDatosDia17>[0]) {
  const datos = useDatosDia17(params);
  const {
    companyId, year, period, onFeedback, isWriteLocked, lockMsg, queryClient, workpaper,
    loadingWp, isErrorWp, errorWp, refetchWp, fiscalLosses, unpostedPaidCfdisCount,
    existingProvisionPoliza, existingExchangePoliza, draftParams, setDraftParams, copySatDyp,
    copiedSatDyp, syncFromWorkpaper
  } = datos;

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
