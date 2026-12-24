import { BalanzaTab } from './reportes/BalanzaTab';
import { EstadoResultadosTab } from './reportes/EstadoResultadosTab';
import { BalanceGeneralTab } from './reportes/BalanceGeneralTab';
import { Anexo24Tab } from './reportes/Anexo24Tab';
import { DossierEntregablesTab } from './reportes/DossierEntregablesTab';
import { FlujosCapitalTab } from './reportes/FlujosCapitalTab';
import { DeclaracionAnualTab } from './reportes/DeclaracionAnualTab';
import { AuxiliaresDiarioTab } from './reportes/AuxiliaresDiarioTab';
import type { useVistaReportes } from './ReportesView';

export function InformesContables(estado: ReturnType<typeof useVistaReportes> & {mesNombre:string}) {
  const {mesNombre} = estado;
  const {
    openLedger, openDeliverables, activeTab, isReadOnlyClient, setActiveTab, satXmlType,
    setSatXmlType, anexo24Options, setAnexo24Options, data, prevReports, isLoadingPrevReports,
    satXmlData, isLoadingXml, isErrorXml, xmlError, refetchXml, cancelledCfdisWithPoliza,
    setBalanzaExportOptions, handleDownloadXml, setIsAnualDirty, safeActiveTab,
    handleResultadosExportContextChange
  } = estado;
  // Antes de separar las cuentas de los metadatos del libro, verificar su origen.
  if (!data || data.simulation) return null;
  return (
    <>
      {/* PESTAÑA 1: BALANZA DE COMPROBACIÓN */}
      {!isReadOnlyClient && safeActiveTab === 'BALANZA' && (
        <div role="tabpanel" id="report-panel-BALANZA" aria-labelledby="report-tab-BALANZA">
          <BalanzaTab
            trialBalance={data.trialBalance}
            company={data.company}
            ejercicio={data.ejercicio}
            periodo={data.periodo}
            mesNombre={mesNombre}
            onSelectAccount={openLedger}
            cancelledCfdisWithPoliza={cancelledCfdisWithPoliza}
            onFilterOptionsChange={setBalanzaExportOptions}
          />
        </div>
      )}

      {/* PESTAÑA 2: ESTADO DE RESULTADOS CON ANÁLISIS VERTICAL (%) */}
      {safeActiveTab === 'RESULTADOS' && (
        <div role="tabpanel" id="report-panel-RESULTADOS" aria-labelledby="report-tab-RESULTADOS">
          <EstadoResultadosTab
            company={data.company}
            ejercicio={data.ejercicio}
            periodo={data.periodo}
            mesNombre={mesNombre}
            incomeStatement={data.incomeStatement}
            onSelectAccount={openLedger}
            onExportContextChange={handleResultadosExportContextChange}
          />
        </div>
      )}

      {/* PESTAÑA 3: BALANCE GENERAL CON ANÁLISIS VERTICAL (%) */}
      {safeActiveTab === 'BALANCE' && (
        <div role="tabpanel" id="report-panel-BALANCE" aria-labelledby="report-tab-BALANCE">
          <BalanceGeneralTab
            company={data.company}
            ejercicio={data.ejercicio}
            periodo={data.periodo}
            mesNombre={mesNombre}
            balanceSheet={data.balanceSheet}
            onSelectAccount={openLedger}
            onViewIncomeStatement={() => setActiveTab('RESULTADOS')}
          />
        </div>
      )}

      {/* PESTAÑA: AUXILIARES Y DIARIO GENERAL */}
      {!isReadOnlyClient && safeActiveTab === 'AUXILIARES' && (
        <div role="tabpanel" id="report-panel-AUXILIARES" aria-labelledby="report-tab-AUXILIARES">
          <AuxiliaresDiarioTab
            company={data.company}
            ejercicio={data.ejercicio}
            periodo={data.periodo}
            trialBalance={data.trialBalance}
            onSelectAccount={openLedger}
          />
        </div>
      )}

      {/* PESTAÑA 4: FLUJOS DE EFECTIVO NIF B-2 & CAMBIOS EN EL CAPITAL NIF B-4 */}
      {safeActiveTab === 'FLUJOS_CAPITAL' && (
        <div role="tabpanel" id="report-panel-FLUJOS_CAPITAL" aria-labelledby="report-tab-FLUJOS_CAPITAL">
          <FlujosCapitalTab
            company={data.company}
            ejercicio={data.ejercicio}
            periodo={data.periodo}
            mesNombre={mesNombre}
            trialBalance={data.trialBalance}
            previousTrialBalance={prevReports?.trialBalance ?? null}
            closingMovementsByAccountId={data.closingMovementsByAccountId ?? null}
            previousClosingMovementsByAccountId={prevReports?.closingMovementsByAccountId ?? null}
            isLoadingPrevReports={isLoadingPrevReports}
            onSelectAccount={openLedger}
          />
        </div>
      )}

      {/* PESTAÑA 5: DECLARACIÓN ANUAL, INFLACIÓN INPC, CUCA, CUFIN & PTU */}
      {!isReadOnlyClient && activeTab === 'ANUAL' && (
        <div
          role="tabpanel"
          id="report-panel-ANUAL"
          aria-labelledby="report-tab-ANUAL"
        >
          <DeclaracionAnualTab
            companyId={data.company.id}
            ejercicio={data.ejercicio}
            onDirtyChange={setIsAnualDirty}
          />
        </div>
      )}

      {/* PESTAÑA 6: EXPORTADOR XML CONTABILIDAD ELECTRÓNICA SAT ANEXO 24 */}
      {!isReadOnlyClient && safeActiveTab === 'ANEXO24' && (
        <div role="tabpanel" id="report-panel-ANEXO24" aria-labelledby="report-tab-ANEXO24">
          <Anexo24Tab
            companyId={data.company.id}
            companyRfc={data.company.rfc}
            ejercicio={data.ejercicio}
            periodo={data.periodo}
            satXmlType={satXmlType}
            setSatXmlType={setSatXmlType}
            anexo24Options={anexo24Options}
            setAnexo24Options={setAnexo24Options}
            satXmlData={satXmlData}
            isLoadingXml={isLoadingXml}
            isErrorXml={isErrorXml}
            xmlError={xmlError}
            onRetryXml={() => void refetchXml()}
            onDownloadXml={handleDownloadXml}
          />
        </div>
      )}

      {/* PESTAÑA 5: DOSSIER DE ENTREGABLES Y CARPETA DE CIERRE */}
      {safeActiveTab === 'ENTREGABLES' && (
        <div role="tabpanel" id="report-panel-ENTREGABLES" aria-labelledby="report-tab-ENTREGABLES">
          <DossierEntregablesTab
            mesNombre={mesNombre}
            ejercicio={data.ejercicio}
            periodo={data.periodo}
            totals={data.totals}
            incomeStatement={data.incomeStatement}
            balanceSheet={data.balanceSheet}
            onOpenDeliverablesModal={(tab) => openDeliverables(tab ?? 'DOSSIER')}
          />
        </div>
      )}
    </>
  );
}
