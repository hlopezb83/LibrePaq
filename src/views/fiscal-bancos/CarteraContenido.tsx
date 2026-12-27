import { AlertCircle, FileCheck2, RefreshCw } from 'lucide-react';
import { Button, ClearFiltersButton, EmptyState, LoadingState, SectionCard } from '../../components/ui';
import { downloadCsvFile } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { findPossibleBankPaymentsForCxcCxp, groupCxcCxpByCounterparty } from '../../shared/engine/cxc-cxp-helpers';
import { CXC_CXP_BUCKET_LABELS, CXC_CXP_BUCKET_META } from './cxcCxpTabHelpers';
import { computeCxcCxpAmarreSummary, CxcCxpAmarreCard } from './CxcCxpAmarreCard';
import { exportCxcCxpStatementXlsx, printCxcCxpStatementPdf } from './CxcCxpExport';
import { CxcCxpHeaderBuckets, type AgingMode } from './CxcCxpHeaderBuckets';
import { CxcCxpStatementView } from './CxcCxpStatementView';
import { CxcCxpTable } from './CxcCxpTable';
import type { usePanelCartera } from './CxcCxpTab';
import { CarteraFiltros } from './CarteraFiltros';
import { c194 } from '../../components/ui/cls';

export function CarteraContenido(estado: ReturnType<typeof usePanelCartera>) {
  const {
    navigate, toast, activeCompany, isReadOnly, mode, setMode, viewMode, bucketFilter,
    setBucketFilter, searchQuery, setSearchQuery, expandedIds, usePeriodEndCutoff,
    setUsePeriodEndCutoff, isExportingXlsx, setIsExportingXlsx, todayIso, periodEndIso,
    hasCutoffToggle, data, isLoading, isError, error, refetch, needsAsOfPolizaAlignment,
    loadingReports, loadingAsOfPolizas, trialBalance, bankLines, toggleExpanded, items,
    filteredItems, bucketCounts
  } = estado;

  if (isError) {
    return (
      <div role="alert" className={c194}>
        <EmptyState
          variant="card" tone="red"
          icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
          title="Error al consultar antigüedad de saldos PPD"
          description={toFriendlyErrorMessage(error, 'Error de conexión con el servidor contable.')}
          actions={<Button variant="primary" onClick={() => void refetch()} leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}>Reintentar consulta</Button>}
        />
      </div>
    );
  }

  if (isLoading || !data) {
    return <LoadingState title="Calculando antigüedad de saldos CxC / CxP y complementos Pago 2.0..." />;
  }

  const modeTabs: ReadonlyArray<{ id: AgingMode; label: string }> = [
    { id: 'CXC', label: `CxC PPD (${data.cxcItems.length})` },
    { id: 'CXP', label: `CxP PPD (${data.cxpItems.length})` }
  ];

  const handleModeChange = (nextMode: AgingMode) => {
    setMode(nextMode);
    setBucketFilter(null);
  };

  const handleExportCsv = () => {
    const headers = ['Cartera', 'RFC', 'RazonSocial', 'SerieFolio', 'UUID', 'Fecha', 'Moneda', 'TotalMXN', 'PagadoMXN', 'SaldoInsolutoMXN', 'DiasAntiguedad', 'Rango'];
    const rows = filteredItems.map((r) => [
      mode, r.rfc, r.nombre, r.serieFolio, r.uuid, r.fecha, r.moneda,
      r.totalOriginalMxn.toFixed(2), r.totalPagadoMxn.toFixed(2), r.saldoInsolutoMxn.toFixed(2),
      r.daysPast, CXC_CXP_BUCKET_LABELS[r.bucket] ?? r.bucket
    ]);
    downloadCsvFile(`Antiguedad_${mode}_${data.asOfDate}.csv`, headers, rows);
    toast.success(`Cartera ${mode} exportada en CSV (${filteredItems.length} registros).`);
  };

  const buckets = mode === 'CXC' ? data.cxcBuckets : data.cxpBuckets;
  const totalInsoluto = mode === 'CXC' ? data.cxcTotal : data.cxpTotal;
  const otherMode: AgingMode = mode === 'CXC' ? 'CXP' : 'CXC';
  const otherCount = mode === 'CXC' ? data.cxpItems.length : data.cxcItems.length;
  const hasFilters = bucketFilter !== null || searchQuery.trim() !== '';
  const partyGroups = groupCxcCxpByCounterparty(filteredItems);
  const bankMatchesByCfdiId = findPossibleBankPaymentsForCxcCxp(filteredItems, bankLines, mode);
  const amarre = computeCxcCxpAmarreSummary(mode, totalInsoluto, trialBalance);
  const compName = activeCompany?.name ?? 'Empresa';
  const compRfc = activeCompany?.rfc ?? 'XAXX010101000';

  const handleExportXlsx = async (targetGroups = partyGroups, targetItems = filteredItems, isIndividualExport = false) => {
    if (isExportingXlsx) return;
    setIsExportingXlsx(true);
    try {
      await exportCxcCxpStatementXlsx({ companyName: compName, companyRfc: compRfc, mode, asOfDate: data.asOfDate, groups: targetGroups, items: targetItems, amarre: isIndividualExport ? null : amarre, isIndividualExport });
      toast.success(`Estado de Cuenta ${mode} exportado en Excel (.xlsx).`);
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, `Error al exportar Estado de Cuenta ${mode} a Excel (.xlsx).`));
    } finally {
      setIsExportingXlsx(false);
    }
  };

  const handlePrintPdf = (targetGroups = partyGroups, isIndividualExport = false) => {
    const ok = printCxcCxpStatementPdf({ companyName: compName, companyRfc: compRfc, mode, asOfDate: data.asOfDate, groups: targetGroups, amarre: isIndividualExport ? null : amarre, isIndividualExport });
    if (!ok) {
      toast.warning(
        'Ventana de impresión bloqueada',
        'Habilita las ventanas emergentes en tu navegador para imprimir o guardar el PDF.'
      );
    }
  };

  return (
    <div className="space-y-4">
      {estado.bankError && <p role="alert">No fue posible verificar todas las cuentas. Se ocultaron las sugerencias de pago. Actualiza la cartera.</p>}
      <CxcCxpHeaderBuckets
        mode={mode}
        onModeChange={handleModeChange}
        modeTabs={modeTabs}
        asOfDate={data.asOfDate}
        hasCutoffToggle={hasCutoffToggle}
        usePeriodEndCutoff={usePeriodEndCutoff}
        onToggleCutoff={() => setUsePeriodEndCutoff((prev) => !prev)}
        todayIso={todayIso}
        periodEndIso={periodEndIso}
        bucketMeta={CXC_CXP_BUCKET_META}
        bucketFilter={bucketFilter}
        onToggleBucket={(key) => setBucketFilter((prev) => (prev === key ? null : key))}
        bucketCounts={bucketCounts}
        buckets={buckets}
        totalInsoluto={totalInsoluto}
        itemsCount={items.length}
      />

      <CxcCxpAmarreCard mode={mode} carteraTotal={totalInsoluto} trialBalance={trialBalance} isLoading={loadingReports || (needsAsOfPolizaAlignment && loadingAsOfPolizas)} />

      <div id="cxc-cxp-panel" role="tabpanel" aria-labelledby={`cxc-cxp-mode-${mode}`}>
        <SectionCard as="div" className="p-0! overflow-x-clip" bodyClassName="mt-0!">
        {items.length > 0 && (
          <CarteraFiltros
            estado={estado} hasFilters={hasFilters} handleExportCsv={handleExportCsv}
            handleExportXlsx={handleExportXlsx} handlePrintPdf={handlePrintPdf} partyCount={partyGroups.length}
          />
        )}

        {filteredItems.length === 0 ? (
          <EmptyState
            icon={<FileCheck2 className="w-6 h-6" aria-hidden="true" />}
            tone="emerald"
            title={
              hasFilters
                ? 'Sin comprobantes PPD que coincidan con el filtro'
                : mode === 'CXC'
                  ? 'Sin facturas emitidas PPD con saldo pendiente'
                  : 'Sin facturas recibidas PPD con saldo pendiente'
            }
            description={
              hasFilters
                ? 'Ajusta los criterios de búsqueda o el rango de antigüedad seleccionado.'
                : 'No hay comprobantes con método de pago PPD en esta cartera o todos han sido liquidados con Complementos de Pago 2.0.'
            }
            actions={
              <>
                {hasFilters && (
                  <ClearFiltersButton onClick={() => { setBucketFilter(null); setSearchQuery(''); }} />
                )}
                {!hasFilters && otherCount > 0 && (
                  <Button size="sm" variant="primary" onClick={() => setMode(otherMode)}>
                    Ver {otherMode === 'CXP' ? 'Cuentas por Pagar (CxP)' : 'Cuentas por Cobrar (CxC)'} ({otherCount})
                  </Button>
                )}
                {!hasFilters && !isReadOnly && (
                  <Button size="sm" variant="secondary" onClick={() => void navigate({ to: '/add' })}>
                    Ir a Bóveda CFDI (ADD)
                  </Button>
                )}
              </>
            }
          />
        ) : viewMode === 'STATEMENT' ? (
          <CxcCxpStatementView
            mode={mode}
            groups={partyGroups}
            bankMatchesByCfdiId={bankMatchesByCfdiId}
            isExportingXlsx={isExportingXlsx}
            onExportPartyXlsx={(g) => handleExportXlsx([g], g.documents, true)}
            onPrintPartyPdf={(g) => handlePrintPdf([g], true)}
          />
        ) : (
          <CxcCxpTable
            mode={mode}
            items={filteredItems}
            bucketMeta={CXC_CXP_BUCKET_META}
            expandedIds={expandedIds}
            onToggleExpanded={toggleExpanded}
            bankMatchesByCfdiId={bankMatchesByCfdiId}
          />
        )}
        </SectionCard>
      </div>
    </div>
  );
}
