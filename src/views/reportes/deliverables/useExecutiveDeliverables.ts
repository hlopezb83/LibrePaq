import type { DeliverableBrandingConfig } from '../../../lib/deliverable-branding';
import { exportDeliverablesXlsx } from '../../../lib/excel-export';
import { downloadDossierClosingZip } from './deliverableDossierExport';
import { toFriendlyErrorMessage } from '../../../lib/friendly-error';
import { exportAllDeliverablesCsv } from './deliverableCsvExport';
import { generateDeliverableSummaryText } from './deliverableSummaryText';
import { DEFAULT_DELIVERABLE_CONFIG, hasAnyDefaultSignature } from './useDeliverableBranding';
import { useOpcionesEntregables } from './useOpcionesEntregables';
import { useDatosEntregables } from './useDatosEntregables';
import { useEntregaOperativa } from '../../../hooks/useEntregaOperativa';

export { DEFAULT_DELIVERABLE_CONFIG, hasAnyDefaultSignature };
export type { DeliverableTabId } from './useOpcionesEntregables';

export function useExecutiveDeliverables(params: Parameters<typeof useOpcionesEntregables>[0]) {
  const opciones = useOpcionesEntregables(params);
  const {
    company, year, period, toast, isReadOnly, dialogRef, activeTab, isExporting,
    setIsExporting, selectedSegmentId, setSelectedSegmentId, branding, includeCoverRatios,
    setIncludeCoverRatios, includeBalanza, setIncludeBalanza, includeResultados,
    setIncludeResultados, includeBalance, setIncludeBalance, includeNifAging,
    setIncludeNifAging, includeDia17, setIncludeDia17, hideZeroAccounts, setHideZeroAccounts,
    selectedDocsCount, copySummaryToClipboard, copiedSummary, setActiveTab
  } = opciones;
  const {
    segments, selectedSegmentLabel, reportsData, isErrorReports, prevMonthReportsData, wrongBook,
    agingData, bankReconciliations, extendedStatements, fiscalData, isLoadingFiscal,
    isErrorFiscal, fiscalError, refetchFiscal, isLoadingData, isLoadingSecondary, isErrorData,
    dataError, refetchData, mesNombre, formatVerticalPct, isrSaldoNoAplicado,
    fechaVencimientoDia17, ratios
  } = useDatosEntregables(opciones);

  const brandingConfig: DeliverableBrandingConfig = {
    firmName: branding.firmName,
    preparerName: branding.preparerName,
    auditorName: branding.auditorName,
    auditorCedula: branding.auditorCedula,
    legalRepName: branding.legalRepName,
    legalRepTitle: branding.legalRepTitle,
    issuanceCity: branding.issuanceCity,
    logoDataUrl: branding.logoDataUrl,
    accountantNotes: branding.accountantNotes
  };

  const { current, deliver } = useEntregaOperativa(company.id,year,period,reportsData,
    [opciones.isOpen,isReadOnly,selectedSegmentId].join('/'));
  const fiscalUnavailable = isErrorFiscal || !fiscalData;
  const exportBlocked = !reportsData || isErrorData || isLoadingSecondary || wrongBook ||
    ((includeDia17 || includeCoverRatios) && fiscalUnavailable);
  const handleClosingZip = async () => {
    if (!reportsData || wrongBook || selectedSegmentId || isErrorReports || (includeDia17 && fiscalUnavailable)) return;
    try {
      await downloadDossierClosingZip({ company, year, period, reportsData, fiscalData, includeDia17 },current);
    } catch (err) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo generar la carpeta de cierre.'));
    }
  };
  const handlePrint = () => { if (!exportBlocked) window.print(); };

  const handleExportAllCsv = () => {
    if (!reportsData || exportBlocked) return;
    const exported = exportAllDeliverablesCsv({
      reportsData,
      prevMonthIncomeStatement: prevMonthReportsData?.incomeStatement,
      fiscalData,
      extendedStatements,
      agingData,
      bankReconciliations,
      company,
      year,
      period,
      formatVerticalPct,
      hideZeroAccounts,
      includeCoverRatios,
      includeBalanza,
      includeResultados,
      includeBalance,
      includeDia17,
      includeNifAging,
      branding: brandingConfig,
      ratios,
      selectedSegmentLabel
    });
    if (exported) toast.success('Paquete .ZIP descargado', 'Se exportaron las cédulas seleccionadas en CSV.');
    else toast.warning('Sin cédulas para exportar', 'No hay cédulas con datos seleccionadas.');
  };

  const handleExportAllXlsx = async () => {
    if (!reportsData || isExporting || exportBlocked) return;
    try {
      setIsExporting(true);
      const exported = await exportDeliverablesXlsx({
        reportsData,
        prevMonthIncomeStatement: prevMonthReportsData?.incomeStatement,
        fiscalData,
        company,
        year,
        period,
        formatVerticalPct,
        extendedStatements,
        bankReconciliations,
        agingData,
        mesNombre,
        hideZeroAccounts,
        includeCoverRatios,
        includeBalanza,
        includeResultados,
        includeBalance,
        includeDia17,
        includeNifAging,
        branding: brandingConfig,
        ratios,
        selectedSegmentLabel
      });
      if (exported) toast.success('Dossier Ejecutivo descargado', 'Se generó el libro en formato Excel (.XLSX).');
      else toast.warning('Sin cédulas para descargar', 'No hay cédulas con datos seleccionadas.');
    } catch (err) {
      console.warn('[Deliverables] Falló exportación XLSX, usando respaldo CSV:', err);
      toast.warning('No se pudo generar el Excel. Se verificará el ejercicio para ofrecer el paquete CSV.');
      await deliver(handleExportAllCsv);
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopyExecutiveSummary = async () => {
    if (!reportsData || wrongBook || isErrorData) return;
    if (fiscalUnavailable) {
      toast.warning('Reintenta la carga de Día 17 antes de copiar el resumen fiscal.');
      return;
    }
    const summary = generateDeliverableSummaryText({
      company, year, mesNombre,
      issuanceCity: branding.issuanceCity,
      issuanceDate: branding.issuanceDate,
      firmName: branding.firmName,
      auditorName: branding.auditorName,
      auditorCedula: branding.auditorCedula,
      legalRepName: branding.legalRepName,
      legalRepTitle: branding.legalRepTitle,
      reportsData, fiscalData, formatVerticalPct,
      accountantNotes: branding.accountantNotes,
      prevMonthEr: prevMonthReportsData?.incomeStatement,
      agingData,
      extendedStatements,
      selectedSegmentLabel
    });
    const copied = await copySummaryToClipboard(summary, 'summary');
    if (copied) toast.success('Resumen Ejecutivo copiado al portapapeles');
    else toast.error('No se pudo copiar el resumen al portapapeles.');
  };

  return {
    dialogRef, activeTab, setActiveTab, isExporting, isReadOnly,
    segments, selectedSegmentId, setSelectedSegmentId, selectedSegmentLabel,
    ...branding,
    includeCoverRatios, setIncludeCoverRatios, includeBalanza, setIncludeBalanza,
    includeResultados, setIncludeResultados, includeBalance, setIncludeBalance,
    includeNifAging, setIncludeNifAging, includeDia17, setIncludeDia17,
    hideZeroAccounts, setHideZeroAccounts, selectedDocsCount, copiedSummary,
    reportsData, prevMonthReportsData, fiscalData, extendedStatements, agingData, bankReconciliations,
    isLoadingData, isLoadingSecondary, isErrorData, dataError, refetchData,
    isLoadingFiscal, isErrorFiscal, fiscalError, refetchFiscal,
    mesNombre, formatVerticalPct,
    isrSaldoNoAplicado, fechaVencimientoDia17,
    handleClosingZip, exportBlocked, fiscalUnavailable,
    handlePrint: () => deliver(handlePrint),
    handleExportAllCsv: () => deliver(handleExportAllCsv),
    handleExportAllXlsx: () => deliver(handleExportAllXlsx),
    handleCopyExecutiveSummary: () => deliver(handleCopyExecutiveSummary)
  };
}
