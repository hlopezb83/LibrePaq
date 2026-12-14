import { readView } from './vistas-codigo';
import { readAjustesComponent } from './ajustes-codigo';
import { readReportComponent } from './reportes-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { ToastProvider } from '../src/context/ToastContext';
import { DeliverableConfigTab } from '../src/views/reportes/deliverables/DeliverableConfigTab';
import { DeliverableHeaderActions } from '../src/views/reportes/deliverables/DeliverableModalHeader';
import { AjustesEfirmaStatusCard } from '../src/views/ajustes/AjustesEfirmaStatusCard';
import { AjustesEmpresaComplianceCards } from '../src/views/ajustes/AjustesEmpresaComplianceCards';
import { AjustesFiscalTab } from '../src/views/ajustes/AjustesFiscalTab';
import { DashboardAddAutomationSection } from '../src/views/dashboard/DashboardAddAutomationSection';
import { Anexo24Tab } from '../src/views/reportes/Anexo24Tab';
import { DeclaracionAnualInputsCard } from '../src/views/reportes/DeclaracionAnualInputsCard';
import { ReportesHeaderBar } from '../src/views/reportes/ReportesHeaderBar';
import type { AnnualTaxInputs } from '../src/shared/types/annual-tax.types';
import type { CfdiDocument, Company } from '../src/shared/types';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

function renderWithRouter(node: ReactNode) {
  const rootRoute = createRootRoute();
  const testRouter = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/'] })
  });
  const qc = new QueryClient();
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <RouterContextProvider router={testRouter}>{node}</RouterContextProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

const SAMPLE_COMPANY: Company = {
  id: 'comp-1',
  name: '[DEMO] Comercializadora Ejemplo S.A. de C.V.',
  rfc: 'CEJ2106158A0',
  regimenFiscal: '601',
  codigoPostal: '06600',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01'
};

const SAMPLE_INPUTS: AnnualTaxInputs = {
  companyId: 'comp-1',
  ejercicio: 2026,
  inpcCierreAnterior: 132.373,
  inpcCierreActual: 138.012,
  cucaInicial: 500000,
  aportacionesCapital: 0,
  reduccionesCapital: 0,
  cufinInicial: 250000,
  dividendosPagados: 0,
  ptuPagadaAnterior: 0,
  noDeduciblesManual: 0,
  deduccionesPersonales: 0
};

describe('R31 Ola 4 — Reportes, Ajustes y Dashboard UX', () => {
  it('[UX-CR-02] DeclaracionAnualInputsCard -> DeclaracionAnualTab -> ReportesView protegen cambios sin guardar', () => {
    const inputsCardSrc = readReportComponent('src/views/reportes/DeclaracionAnualInputsCard.tsx');
    expect(inputsCardSrc).toContain('onDirtyChange?: (dirty: boolean) => void');
    expect(inputsCardSrc).toContain('Descartar');

    const tabSrc = readReportComponent('src/views/reportes/DeclaracionAnualTab.tsx');
    expect(tabSrc).toContain('onDirtyChange?: (dirty: boolean) => void');
    expect(tabSrc).toContain('onDirtyChange={onDirtyChange}');

    const viewSrc = readView('src/views/ReportesView.tsx', 'EstadoDeReportes', 'InformesContables');
    expect(viewSrc).toContain('InlineConfirm');
    expect(viewSrc).toContain("safeActiveTab === 'ANUAL' && isAnualDirty");
    expect(viewSrc).toContain('onDirtyChange={setIsAnualDirty}');

    const html = renderToStaticMarkup(
      <DeclaracionAnualInputsCard
        inputs={SAMPLE_INPUTS}
        tipoRegimenAnual="PM_GENERAL"
        isSaving={false}
        onSave={() => {}}
      />
    );
    expect(html).toContain('Parámetros Anuales, INPC, CUCA y CUFIN (2026)');
  });

  it('[UX-AL-05] Sanitiza errores con toFriendlyErrorMessage en Reportes y Dossier', () => {
    const files = [
      'src/views/reportes/BalanzaTab.tsx',
      'src/views/reportes/EstadoResultadosTab.tsx',
      'src/views/reportes/BalanceGeneralTab.tsx',
      'src/views/reportes/Anexo24Tab.tsx',
      'src/views/reportes/AuxiliaresDiarioTab.tsx',
      'src/views/reportes/DeclaracionAnualLossesCard.tsx',
      'src/views/reportes/deliverables/ExecutiveDeliverablePackageModal.tsx'
    ];
    for (const file of files) {
      const src = readReportComponent(file);
      expect(src).toContain('toFriendlyErrorMessage(');
    }

    const anexoHtml = renderToStaticMarkup(
      <ToastProvider>
        <Anexo24Tab
          companyRfc={SAMPLE_COMPANY.rfc}
          ejercicio={2026}
          periodo={10}
          satXmlType="balanza"
          setSatXmlType={() => {}}
          anexo24Options={{
            tipoEnvio: 'N',
            fechaModBal: '2026-10-31',
            tipoSolicitud: 'AF',
            numOrden: '',
            numTramite: ''
          }}
          setAnexo24Options={() => {}}
          satXmlData={undefined}
          isLoadingXml={false}
          isErrorXml={true}
          xmlError={new Error('JWT expired at 2026-10-01')}
          onRetryXml={() => {}}
          onDownloadXml={() => {}}
        />
      </ToastProvider>
    );
    expect(anexoHtml).toContain('No se pudo generar el XML Anexo 24');
    expect(anexoHtml).not.toContain('JWT expired');
  });

  it('[UX-ME-01 + UX-ME-08 + UX-BA-05] Balanza empty state, Losses empty state/text-right, 12COL hint, DeliverableConfig InlineConfirm y Copiar Resumen aria-live', () => {
    const balanzaSrc = readReportComponent('src/views/reportes/BalanzaTab.tsx');
    expect(balanzaSrc).toContain('La empresa aún no tiene cuentas contables');
    expect(balanzaSrc).toContain('No se encontraron cuentas con los filtros actuales.');

    const lossesSrc = readReportComponent('src/views/reportes/DeclaracionAnualLossesCard.tsx');
    expect(lossesSrc).toContain('losses.length === 0');
    expect(lossesSrc).toContain('Sin pérdidas fiscales registradas');
    expect(lossesSrc).toContain('font-mono tabular-nums text-right');

    const header12ColHtml = renderToStaticMarkup(
      <ReportesHeaderBar
        company={SAMPLE_COMPANY}
        mesNombre="Octubre"
        ejercicio={2026}
        periodo={10}
        activeTab="RESULTADOS"
        isResultados12Col={true}
        onTabChange={() => {}}
        onOpenDeliverables={() => {}}
        onExportCsv={() => {}}
      />
    );
    expect(header12ColHtml).toContain('Vista 12 Col: exporta Excel (.CSV) para evitar recorte al imprimir');

    const configSrc = readReportComponent('src/views/reportes/deliverables/DeliverableConfigTab.tsx');
    expect(configSrc).toContain('confirmApplyAll');
    expect(configSrc).toContain('¿Aplicar membrete a todo el Despacho?');

    const configHtml = renderToStaticMarkup(
      <DeliverableConfigTab
        firmName="Despacho"
        setFirmName={() => {}}
        preparerName="Juan"
        setPreparerName={() => {}}
        issuanceCity="CDMX"
        setIssuanceCity={() => {}}
        issuanceDate="2026-10-31"
        setIssuanceDate={() => {}}
        auditorName="María"
        setAuditorName={() => {}}
        auditorCedula="123456"
        setAuditorCedula={() => {}}
        legalRepName="Pedro"
        setLegalRepName={() => {}}
        legalRepTitle="Director"
        setLegalRepTitle={() => {}}
        logoDataUrl=""
        setLogoDataUrl={() => {}}
        accountantNotes=""
        setAccountantNotes={() => {}}
        includeCoverRatios={true}
        setIncludeCoverRatios={() => {}}
        includeBalanza={true}
        setIncludeBalanza={() => {}}
        includeResultados={true}
        setIncludeResultados={() => {}}
        includeBalance={true}
        setIncludeBalance={() => {}}
        includeNifAging={true}
        setIncludeNifAging={() => {}}
        includeDia17={true}
        setIncludeDia17={() => {}}
        canSaveAtOrgLevel={true}
        onSaveOrgBranding={() => {}}
        onPreviewDossier={() => {}}
      />
    );
    expect(configHtml).toContain('Aplicar a todo el Despacho');

    const actionsHtml = renderToStaticMarkup(
      <DeliverableHeaderActions
        copiedSummary={true}
        isDataReady={true}
        selectedDocsCount={4}
        onCopySummary={() => {}}
        onExportCsv={() => {}}
        onPrint={() => {}}
        activeTab="DOSSIER"
      />
    );
    expect(actionsHtml).toContain('aria-live="polite"');
    expect(actionsHtml).toContain('Resumen ejecutivo copiado al portapapeles');
  });

  it('[UX-AL-03] AjustesFiscalTab valida coefUtilidad > 1 sin truncar, alinea inputs y usa live region', () => {
    const html = renderWithRouter(
      <AjustesFiscalTab
        companyId={SAMPLE_COMPANY.id}
        currentYear={2026}
        currentPeriod={10}
        coefUtilidad="1.5"
        setCoefUtilidad={() => {}}
        tcDof="18.5"
        setTcDof={() => {}}
        perdidasAnt="0"
        setPerdidasAnt={() => {}}
        pagosAnt="0"
        setPagosAnt={() => {}}
        saldoIvaAnt="0"
        setSaldoIvaAnt={() => {}}
        ptuPagada="0"
        setPtuPagada={() => {}}
        ivaRetEnteradoAnt="0"
        setIvaRetEnteradoAnt={() => {}}
        regimenFiscal="601"
        rfc={SAMPLE_COMPANY.rfc}
        isFiscalDirty={true}
        canSaveFiscalParams={true}
        onResetFiscal={() => {}}
        saveFiscalParamsMutation={{ mutate: () => {}, isPending: false }}
      />
    );
    expect(html).toContain('Captura el coeficiente en decimal entre 0 y 1, ej. 0.1845');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('role="status" aria-live="polite"');
    expect(html).toContain('Cambios sin guardar');
    expect(html).toContain('tabular-nums text-right');

    const fiscalSrc = readAjustesComponent('src/views/ajustes/AjustesFiscalTab.tsx');
    expect(fiscalSrc).not.toContain('normalizeDecimalDraft(coefUtilidad, 1)');
    expect(fiscalSrc).toContain('!canSave || isCoefInvalid');
  });

  it('[UX-ME-02 + UX-ME-03 + UX-ME-10] Ajustes e.firma y Candado Fiscal', () => {
    const useEfirmaSrc = readSrc('src/views/ajustes/useAjustesEfirma.ts');
    expect(useEfirmaSrc).toContain('refetchFiel,');

    const efirmaStatusHtml = renderToStaticMarkup(
      <AjustesEfirmaStatusCard
        activeCompany={SAMPLE_COMPANY}
        fielStatus={null}
        isLoadingFiel={false}
        isErrorFiel={true}
        refetchFiel={() => {}}
        isUploadingFiel={true}
        isReadOnly={false}
        handleGenerateTestFiel={() => {}}
      />
    );
    expect(efirmaStatusHtml).toContain('Reintentar');
    expect(efirmaStatusHtml).toContain('Cargar e.firma de prueba (Solo Demo)');

    const efirmaTabSrc = readAjustesComponent('src/views/ajustes/AjustesEfirmaTab.tsx');
    expect(efirmaTabSrc).toContain('cerInputRef.current.value');
    expect(efirmaTabSrc).toContain('keyInputRef.current.value');
    expect(efirmaTabSrc).toContain('hasIncompletePair');

    const complianceSrc = readSrc('src/views/ajustes/AjustesEmpresaComplianceCards.tsx');
    expect(complianceSrc).toContain('wasPendingRef');
    expect(complianceSrc).not.toContain('<Loader2');
    const lockHtml = renderToStaticMarkup(
      <AjustesEmpresaComplianceCards
        activeCompany={SAMPLE_COMPANY}
        compMask="XXX-XX-XXX"
        periodLock={{ isLocked: false }}
        togglePeriodLockMutation={{ mutate: () => {}, isPending: false }}
      />
    );
    expect(lockHtml).toContain('Bloquear Periodo Fiscal');
  });

  it('[UX-ME-09 + UX-BA-01] Dashboard focus-visible y title en nombre truncado', () => {
    const kpisSrc = readView('src/views/dashboard/DashboardKpisGrid.tsx', 'IndicadoresOperativos');
    expect(kpisSrc).toContain('focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700');

    const closingSrc = readSrc('src/views/dashboard/DashboardClosingCycle.tsx');
    expect(closingSrc).toContain('focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700');

    const pendingCfdi: CfdiDocument = {
      id: 'cfdi-1',
      companyId: 'comp-1',
      uuid: '12345678-1234-1234-1234-123456789012',
      direction: 'RECIBIDO',
      tipoComprobante: 'I',
      serie: 'A',
      folio: '101',
      emisorRfc: 'AAA010101AAA',
      emisorNombre: 'Proveedor Muy Largo de Servicios Contables S.A. de C.V.',
      receptorRfc: 'CEJ2106158A0',
      receptorNombre: 'Comercializadora Ejemplo',
      fecha: '2026-10-15',
      claveProdServ: '84111500',
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: 1000,
      descuento: 0,
      ivaTrasladado: 160,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 1160,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'G03',
      conceptoPrincipal: 'Honorarios profesionales',
      statusSat: 'VIGENTE',
      polizaId: null,
      xmlRaw: '<cfdi:Comprobante />',
      createdAt: '2026-10-15'
    };

    const addHtml = renderWithRouter(
      <DashboardAddAutomationSection
        pendingCfdis={[pendingCfdi]}
        isBatchPending={false}
        onBatchAutoPoliza={() => {}}
        isSinglePending={false}
        onSingleAutoPoliza={() => {}}
      />
    );
    expect(addHtml).toContain('title="Proveedor Muy Largo de Servicios Contables S.A. de C.V."');
  });
});
