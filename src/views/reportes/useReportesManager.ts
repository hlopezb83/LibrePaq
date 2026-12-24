import { downloadBlobFile } from '../../lib/formatters';
import { exportActiveReportCsv } from './reportesCsvExport';
import { computeMonthlyIncomeStatement12Col } from '../../shared/engine/income-statement-12m.engine';
import { useOpcionesReportes } from './useOpcionesReportes';
import { useDatosReportes } from './useDatosReportes';
import { useEntregaOperativa } from '../../hooks/useEntregaOperativa';

export function useReportesManager() {
  const opciones = useOpcionesReportes();
  const {
    isReadOnlyClient, toast, isDossierRequested, activeTab, satXmlType, setSatXmlType,
    anexo24Options, setAnexo24Options, balanzaExportOptions, setBalanzaExportOptions,
    resultadosExportContext, setResultadosExportContext, setActiveTab, consumeDossierParam
  } = opciones;
  const {
    isPeriodLocked, data, isLoading, isError, error, refetch, prevReports,
    isLoadingPrevReports, annualTaxData, isEr12Col, er12Accounts, er12Polizas,
    cancelledCfdisWithPoliza, satXmlData, isLoadingXml, isErrorXml, xmlError, refetchXml
  } = useDatosReportes(opciones);

  const { deliver } = useEntregaOperativa(opciones.activeCompanyId, opciones.currentYear, opciones.currentPeriod,
    activeTab === 'ANEXO24' ? satXmlData : data, activeTab);
  const handleDownloadXml = () => {
    if (!satXmlData || isLoadingXml || isErrorXml || !data || data.simulation || isReadOnlyClient || activeTab !== 'ANEXO24') return;
    return deliver(() => {
      downloadBlobFile(satXmlData.filename, satXmlData.xml, 'application/xml;charset=utf-8');
      toast.success(`XML Anexo 24 descargado: ${satXmlData.filename}`);
    });
  };

  const handleExportBalanzaCsv = () => {
    if (!data || data.simulation || (activeTab === 'RESULTADOS' && (resultadosExportContext.comparisonBlocked || resultadosExportContext.data?.simulation))) return;
    if (isReadOnlyClient && activeTab !== 'RESULTADOS' && activeTab !== 'BALANCE') return;
    if (activeTab === 'ANUAL' && !annualTaxData) {
      toast.info('Calculando Declaración Anual', 'Intenta exportar nuevamente en un segundo.');
      return;
    }
    if (isEr12Col) {
      if (!er12Accounts || !er12Polizas) {
        toast.info('Calculando Estado de Resultados 12 Columnas', 'Intenta exportar nuevamente en un segundo.');
        return;
      }
      const incomeStatement12Col = computeMonthlyIncomeStatement12Col(
        data.company,
        er12Accounts,
        er12Polizas,
        data.ejercicio,
        { businessSegmentId: resultadosExportContext.selectedSegmentId || null }
      );
      const msg = exportActiveReportCsv({
        activeTab,
        data,
        segmentLabel: resultadosExportContext.segmentLabel ?? null,
        incomeStatement12Col
      });
      toast.success(msg);
      return;
    }
    if (activeTab === 'RESULTADOS' && resultadosExportContext.selectedSegmentId && !resultadosExportContext.data) {
      toast.info('Cargando Estado de Resultados del segmento', 'Intenta exportar nuevamente en un segundo.');
      return;
    }
    const effectiveData =
      activeTab === 'RESULTADOS' && resultadosExportContext.data
        ? resultadosExportContext.data
        : data;
    const prevMonthIncomeStatement =
      activeTab === 'RESULTADOS'
        ? (resultadosExportContext.prevMonthIncomeStatement ?? null)
        : undefined;
    const segmentLabel =
      activeTab === 'RESULTADOS' ? (resultadosExportContext.segmentLabel ?? null) : undefined;
    const msg = exportActiveReportCsv({
      activeTab,
      data: effectiveData,
      annualTaxData,
      balanzaOptions: balanzaExportOptions,
      prevMonthIncomeStatement,
      segmentLabel
    });
    toast.success(msg);
  };

  return {
    activeTab,
    isReadOnlyClient,
    setActiveTab,
    isDossierRequested,
    consumeDossierParam,
    satXmlType,
    setSatXmlType,
    anexo24Options,
    setAnexo24Options,
    data,
    prevReports,
    isLoadingPrevReports,
    isLoading,
    isError,
    error,
    refetch,
    isPeriodLocked,
    satXmlData,
    isLoadingXml,
    isErrorXml,
    xmlError,
    refetchXml,
    cancelledCfdisWithPoliza,
    setBalanzaExportOptions,
    setResultadosExportContext,
    handleDownloadXml,
    handleExportBalanzaCsv: () => deliver(handleExportBalanzaCsv)
  };
}
