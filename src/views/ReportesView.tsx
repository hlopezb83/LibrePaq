import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { Button, EmptyState, InlineConfirm, SectionCard } from '../components/ui';
import { toFriendlyErrorMessage } from '../lib/friendly-error';
import type { FinancialStatementsResponse } from '../shared/types';
import { MESES_SAT } from '../shared/sat-constants';
import { useUIModal } from '../context/UIModalContext';
import { useCompany } from '../context/CompanyContext';
import { usePersonal605Mode } from '../lib/personal-605-mode';
import { DeclaracionAnual605View } from './reportes/DeclaracionAnual605View';
import { PARTNER_ALLOWED_REPORT_TABS, ReportesHeaderBar, type ReportTabId } from './reportes/ReportesHeaderBar';
import { BalanzaTab } from './reportes/BalanzaTab';
import { EstadoResultadosTab } from './reportes/EstadoResultadosTab';
import { BalanceGeneralTab } from './reportes/BalanceGeneralTab';
import { Anexo24Tab } from './reportes/Anexo24Tab';
import { DossierEntregablesTab } from './reportes/DossierEntregablesTab';
import { FlujosCapitalTab } from './reportes/FlujosCapitalTab';
import { DeclaracionAnualTab } from './reportes/DeclaracionAnualTab';
import { AuxiliaresDiarioTab } from './reportes/AuxiliaresDiarioTab';
import { useReportesManager } from './reportes/useReportesManager';

export function ReportesView() {
  const { activeCompany } = useCompany();
  return usePersonal605Mode(activeCompany).isPersonal605Active ? <DeclaracionAnual605View /> : <ReportesFullView />;
}

function ReportesFullView() {
  const { activeCompanyId } = useCompany();
  const { openLedger, openDeliverables } = useUIModal();
  const {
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
    handleExportBalanzaCsv
  } = useReportesManager();

  const hasAutoOpenedDossierRef = useRef(false);
  useEffect(() => {
    if (!isDossierRequested) {
      hasAutoOpenedDossierRef.current = false;
      return;
    }
    if (hasAutoOpenedDossierRef.current) return;
    hasAutoOpenedDossierRef.current = true;
    setActiveTab('ENTREGABLES');
    openDeliverables('DOSSIER');
    consumeDossierParam();
  }, [isDossierRequested, setActiveTab, openDeliverables, consumeDossierParam]);

  const [isAnualDirty, setIsAnualDirty] = useState(false);
  const [pendingTab, setPendingTab] = useState<ReportTabId | null>(null);
  const [resultadosViewMode, setResultadosViewMode] = useState<'7COL' | '12COL'>('7COL');

  const safeActiveTab =
    isReadOnlyClient && !PARTNER_ALLOWED_REPORT_TABS.has(activeTab)
      ? 'ENTREGABLES'
      : activeTab;

  useEffect(() => {
    setIsAnualDirty(false);
    setPendingTab(null);
  }, [activeCompanyId]);

  useEffect(() => {
    if (safeActiveTab !== 'ANUAL') {
      setIsAnualDirty(false);
      setPendingTab(null);
    }
  }, [safeActiveTab]);

  const handleTabChange = useCallback(
    (nextTab: ReportTabId) => {
      if (nextTab === safeActiveTab) return;
      if (safeActiveTab === 'ANUAL' && isAnualDirty) {
        setPendingTab(nextTab);
        return;
      }
      setPendingTab(null);
      setActiveTab(nextTab);
    },
    [safeActiveTab, isAnualDirty, setActiveTab]
  );

  const handleResultadosExportContextChange = useCallback(
    (ctx: {
      data?: FinancialStatementsResponse | null;
      prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null;
      segmentLabel?: string | null;
      viewMode?: '7COL' | '12COL';
      selectedSegmentId?: string;
    }) => {
      setResultadosViewMode(ctx.viewMode ?? '7COL');
      setResultadosExportContext(ctx);
    },
    [setResultadosExportContext]
  );

  const deliverableTabForActive =
    safeActiveTab === 'BALANZA' || safeActiveTab === 'RESULTADOS' || safeActiveTab === 'BALANCE'
      ? safeActiveTab
      : 'DOSSIER';

  if (isError) {
    return (
      <div role="alert" className="max-w-lg mx-auto my-12">
        <EmptyState
          variant="card"
          tone="red"
          icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
          title="Error al generar Estados Financieros"
          description={toFriendlyErrorMessage(error, 'Error desconocido de conexión')}
          actions={
            <Button
              variant="primary"
              onClick={() => void refetch()}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Reintentar cálculo
            </Button>
          }
        />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <SectionCard as="div" className="p-10! text-center">
        <div
          role="status"
          aria-live="polite"
          aria-busy="true"
          className="text-xs text-slate-600 flex items-center justify-center gap-2"
        >
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
          <span>Calculando estados financieros y balanza de comprobación...</span>
        </div>
      </SectionCard>
    );
  }

  const mesNombre =
    MESES_SAT.find((m) => m.periodo === data.periodo)?.nombre || 'Octubre';

  return (
    <div className="space-y-4">
      {/* Encabezado de Reportes y Navegación entre Pestañas */}
      <ReportesHeaderBar
        company={data.company}
        mesNombre={mesNombre}
        ejercicio={data.ejercicio}
        periodo={data.periodo}
        activeTab={safeActiveTab}
        isPeriodLocked={isPeriodLocked}
        isReadOnlyClient={isReadOnlyClient}
        isResultados12Col={safeActiveTab === 'RESULTADOS' && resultadosViewMode === '12COL'}
        onTabChange={handleTabChange}
        onOpenDeliverables={() => openDeliverables(deliverableTabForActive)}
        onExportCsv={handleExportBalanzaCsv}
      />

      {pendingTab && (
        <div className="no-print">
          <InlineConfirm
            tone="warning"
            message="Tienes cambios sin guardar en Declaración Anual. ¿Deseas salir sin guardar?"
            confirmLabel="Salir sin guardar"
            cancelLabel="Seguir editando"
            ariaLabel="Confirmar cambio de pestaña con cambios sin guardar en Declaración Anual"
            className="w-full justify-between"
            onConfirm={() => {
              const target = pendingTab;
              setPendingTab(null);
              setIsAnualDirty(false);
              setActiveTab(target);
            }}
            onCancel={() => setPendingTab(null)}
          />
        </div>
      )}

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
    </div>
  );
}
