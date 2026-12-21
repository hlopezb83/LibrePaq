import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { annualTaxClient } from '../../lib/annual-tax-client';
import { apiClient } from '../../lib/api-client';
import { detectCancelledCfdisWithLivePoliza } from '../../shared/engine/three-way-tieout.helpers';
import { isValidSatNumOrden, isValidSatNumTramite } from '../../shared/sat-anexo24';
import { type useOpcionesReportes } from './useOpcionesReportes';

export function useDatosReportes(opciones: ReturnType<typeof useOpcionesReportes>) {
  const {
    activeCompanyId, isReadOnlyClient, currentYear, currentPeriod, activeTab, satXmlType,
    anexo24Options, resultadosExportContext
  } = opciones;

  const { data: periodLock } = useQuery({
    queryKey: ['period-lock', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear ?? 2026, currentPeriod ?? 10),
    enabled: Boolean(activeCompanyId && currentYear && currentPeriod)
  });
  const isPeriodLocked = Boolean(periodLock?.isLocked);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['reports', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getReports(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });

  const { data: prevReports, isLoading: isLoadingPrevReports } = useQuery({
    queryKey: ['reports', activeCompanyId, currentYear ? currentYear - 1 : undefined, 13],
    queryFn: () => apiClient.getReports(activeCompanyId, (currentYear ?? 2026) - 1, 13),
    enabled: Boolean(
      activeCompanyId && activeTab === 'FLUJOS_CAPITAL' && currentYear && currentYear > 2000
    )
  });

  const { data: annualTaxData } = useQuery({
    queryKey: ['annual-tax', activeCompanyId, currentYear ?? 2026],
    queryFn: () => annualTaxClient.getAnnualTaxSummary(activeCompanyId, currentYear ?? 2026),
    enabled: Boolean(activeCompanyId && activeTab === 'ANUAL' && !isReadOnlyClient)
  });

  const { data: balanzaCfdis = [] } = useQuery({
    queryKey: ['cfdis', activeCompanyId, 'cancelled'],
    queryFn: () => apiClient.getCfdis(activeCompanyId, { cancelledOnly: true, includeXml: false }),
    enabled: Boolean(activeCompanyId && activeTab === 'BALANZA' && !isReadOnlyClient)
  });

  const { data: balanzaPolizas = [] } = useQuery({
    queryKey: ['polizas', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPolizas(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId && activeTab === 'BALANZA' && !isReadOnlyClient)
  });

  const isEr12Col = activeTab === 'RESULTADOS' && resultadosExportContext.viewMode === '12COL';
  const er12Year = data?.ejercicio ?? currentYear ?? 2026;
  const { data: er12Accounts } = useQuery({
    queryKey: ['accounts', activeCompanyId, er12Year, 12],
    queryFn: () => apiClient.getAccounts(activeCompanyId, er12Year, 12),
    enabled: Boolean(activeCompanyId && isEr12Col)
  });
  const { data: er12Polizas } = useQuery({
    queryKey: ['polizas', activeCompanyId, er12Year, 'ALL'],
    queryFn: () => apiClient.getPolizas(activeCompanyId, er12Year, 'ALL'),
    enabled: Boolean(activeCompanyId && isEr12Col)
  });

  const cancelledCfdisWithPoliza = useMemo(
    () =>
      detectCancelledCfdisWithLivePoliza(
        balanzaCfdis,
        balanzaPolizas,
        data?.ejercicio ?? currentYear,
        data?.periodo ?? currentPeriod
      ),
    [balanzaCfdis, balanzaPolizas, data?.ejercicio, data?.periodo, currentYear, currentPeriod]
  );

  const validOrdenQuery =
    !anexo24Options.numOrden.trim() || isValidSatNumOrden(anexo24Options.numOrden)
      ? anexo24Options.numOrden.trim().toUpperCase() || undefined
      : undefined;
  const validTramiteQuery =
    !anexo24Options.numTramite.trim() || isValidSatNumTramite(anexo24Options.numTramite)
      ? anexo24Options.numTramite.trim().toUpperCase() || undefined
      : undefined;

  const {
    data: satXmlData,
    isLoading: isLoadingXml,
    isError: isErrorXml,
    error: xmlError,
    refetch: refetchXml
  } = useQuery({
    queryKey: [
      'sat-xml',
      activeCompanyId,
      satXmlType,
      currentYear,
      currentPeriod,
      anexo24Options.tipoEnvio,
      anexo24Options.fechaModBal,
      anexo24Options.balanzaLevel,
      anexo24Options.omitZeroAccounts,
      anexo24Options.tipoSolicitud,
      validOrdenQuery,
      validTramiteQuery
    ],
    queryFn: () =>
      apiClient.getSatXml(activeCompanyId, satXmlType, currentYear, currentPeriod, {
        tipoEnvio: anexo24Options.tipoEnvio,
        fechaModBal: anexo24Options.fechaModBal,
        balanzaLevel: anexo24Options.balanzaLevel,
        omitZeroAccounts: anexo24Options.omitZeroAccounts,
        tipoSolicitud: anexo24Options.tipoSolicitud,
        numOrden: validOrdenQuery,
        numTramite: validTramiteQuery
      }),
    enabled: Boolean(activeCompanyId && activeTab === 'ANEXO24' && !isReadOnlyClient)
  });

  return {
    isPeriodLocked, data, isLoading, isError, error, refetch, prevReports,
    isLoadingPrevReports, annualTaxData, isEr12Col, er12Accounts, er12Polizas,
    cancelledCfdisWithPoliza, satXmlData, isLoadingXml, isErrorXml, xmlError, refetchXml
  };
}
