import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { annualTaxClient } from '../../lib/annual-tax-client';
import { apiClient } from '../../lib/api-client';
import { canReadExerciseReports } from '../../lib/rebuild-year';
import { detectCancelledCfdisWithLivePoliza } from '../../shared/engine/three-way-tieout.helpers';
import { isValidSatNumOrden, isValidSatNumTramite } from '../../shared/sat-anexo24';
import { type useOpcionesReportes } from './useOpcionesReportes';

export function descartarArchivosFiscales(client: QueryClient, companyId: string, year: number) {
  return client.resetQueries({predicate: q => {
    const [kind,company,yearOrType,periodOrYear] = q.queryKey;
    if (company !== companyId) return false;
    return (kind === 'sat-xml' && periodOrYear === year) ||
      ((kind === 'annual-tax' || kind === 'diot' || kind === 'fiscal-workpaper') && yearOrType === year);
  }});
}

export function useDatosReportes(opciones: ReturnType<typeof useOpcionesReportes>) {
  const {
    activeCompanyId, isReadOnlyClient, currentYear, currentPeriod, activeTab, satXmlType,
    anexo24Options, resultadosExportContext
  } = opciones;

  const client = useQueryClient();
  const pilot = canReadExerciseReports();
  const preview = !isReadOnlyClient && ['BALANZA','BALANCE','RESULTADOS'].includes(activeTab) && pilot;
  const { data, isLoading: loading, isFetching, isError, error, refetch } = useQuery({
    queryKey: preview
      ? ['reports', activeCompanyId, currentYear, currentPeriod, 'exercise-ledger']
      : ['reports', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => preview
      ? apiClient.getReports(activeCompanyId, currentYear, currentPeriod, { activeExercise: true })
      : apiClient.getReports(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId),
    ...(preview ? { gcTime: 0, staleTime: 0, refetchOnWindowFocus: 'always' as const, refetchOnMount: 'always' as const } : {})
  });
  const isLoading = loading || (preview && isFetching);
  const operational = !preview || Boolean(data && !data.simulation && !isLoading && !isError);
  useEffect(() => {
    if (!pilot) return;
    const reload = (event: Event) => {
      const scope = (event as CustomEvent<{ company: string; year: number }>).detail;
      if (!scope || scope.company !== activeCompanyId || !Number.isInteger(scope.year)) return;
      // Restablecer también los XML inactivos. Invalidar por sí solo conservaría el archivo anterior.
      void descartarArchivosFiscales(client,scope.company,scope.year);
      if (preview && scope.year === currentYear) void refetch();
    };
    window.addEventListener('lp:exercise-activated', reload);
    return () => window.removeEventListener('lp:exercise-activated', reload);
  }, [pilot, preview, client, activeCompanyId, currentYear, refetch]);

  const { data: periodLock } = useQuery({
    queryKey: ['period-lock', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear ?? 2026, currentPeriod ?? 10),
    enabled: Boolean(operational && activeCompanyId && currentYear && currentPeriod)
  });
  const isPeriodLocked = Boolean(periodLock?.isLocked);

  const { data: previous, isLoading: isLoadingPrevReports, refetch: retryPrevious } = useQuery({
    queryKey: ['reports', activeCompanyId, currentYear ? currentYear - 1 : undefined, 13],
    queryFn: () => apiClient.getReports(activeCompanyId, (currentYear ?? 2026) - 1, 13),
    enabled: Boolean(
      activeCompanyId && activeTab === 'FLUJOS_CAPITAL' && currentYear && currentYear > 2000
    )
  });

  const invalidComparison = activeTab === 'FLUJOS_CAPITAL' && Boolean(previous?.simulation);
  const prevReports = previous?.simulation ? undefined : previous;

  const { data: annualTaxData } = useQuery({
    queryKey: ['annual-tax', activeCompanyId, currentYear ?? 2026],
    queryFn: () => annualTaxClient.getAnnualTaxSummary(activeCompanyId, currentYear ?? 2026),
    enabled: Boolean(activeCompanyId && activeTab === 'ANUAL' && !isReadOnlyClient)
  });

  const { data: balanzaCfdis = [] } = useQuery({
    queryKey: ['cfdis', activeCompanyId, 'cancelled'],
    queryFn: () => apiClient.getCfdis(activeCompanyId, { cancelledOnly: true, includeXml: false }),
    enabled: Boolean(operational && activeCompanyId && activeTab === 'BALANZA' && !isReadOnlyClient)
  });

  const { data: balanzaPolizas = [] } = useQuery({
    queryKey: ['polizas', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPolizas(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(operational && activeCompanyId && activeTab === 'BALANZA' && !isReadOnlyClient)
  });

  const isEr12Col = operational && activeTab === 'RESULTADOS' && resultadosExportContext.viewMode === '12COL';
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
    isLoading: loadingXml,
    isFetching: fetchingXml,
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
    enabled: Boolean(activeCompanyId && activeTab === 'ANEXO24' && !isReadOnlyClient),
    ...(pilot ? { gcTime: 0, staleTime: 0, refetchOnWindowFocus: 'always' as const, refetchOnMount: 'always' as const } : {})
  });
  const isLoadingXml = loadingXml || (pilot && fetchingXml);

  return {
    isPeriodLocked, data, isLoading, isError: isError || invalidComparison,
    error: invalidComparison ? new Error('El comparativo anual requiere un cierre operativo.') : error,
    refetch: invalidComparison ? retryPrevious : refetch, prevReports,
    isLoadingPrevReports, annualTaxData, isEr12Col, er12Accounts, er12Polizas,
    cancelledCfdisWithPoliza, satXmlData: isLoadingXml || isErrorXml ? undefined : satXmlData,
    isLoadingXml, isErrorXml, xmlError, refetchXml
  };
}
