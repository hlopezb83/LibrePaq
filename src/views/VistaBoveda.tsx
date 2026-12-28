import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button, EmptyState, SectionCard } from '../components/ui';
import { CfdiAlertsBanners } from './cfdi/CfdiAlertsBanners';
import { CfdiBatchActionBar } from './cfdi/CfdiBatchActionBar';
import { CfdiDropzoneBar } from './cfdi/CfdiDropzoneBar';
import { CfdiFilterBar } from './cfdi/CfdiFilterBar';
import { CfdiTable } from './cfdi/CfdiTable';
import { toFriendlyErrorMessage } from '../lib/friendly-error';
import { MESES_SAT } from '../shared/sat-constants';
import type { useVistaBoveda } from './AddCfdiView';
import { DialogosDeComprobantes } from './DialogosDeComprobantes';

export function VistaBoveda(estado: ReturnType<typeof useVistaBoveda>) {
  const {
    isReversingCancelled, setIsSatMetadataOpen, setIsBatchPreviewOpen, activeCompany,
    activeCompanyId, currentYear, currentPeriod, isPeriodLocked, isReadOnlyClient,
    fileInputRef, tab, setTab, tipoFilter, setTipoFilter, metodoFilter, setMetodoFilter,
    statusSatFilter, setStatusSatFilter, formaPagoFilter, setFormaPagoFilter, searchQuery,
    setSearchQuery, setIsSimulatorOpen, selectedCfdiIds, setSelectedCfdiIds,
    setPreviewInvoiceCfdi, isDragging, setIsDragging, isUploadingFiles, uploadBatchProgress,
    isExportingZip, copiedUuid, confirmDeleteCfdiId, setConfirmDeleteCfdiId, hasActiveFilters,
    hasSecondaryFilters, resetFilters, showSoapFielPanel, setShowSoapFielPanel, periodScope,
    setPeriodScope, sortField, sortDir, toggleSort, countInCurrentPeriod, countInCurrentYear,
    pendingCfdis, isLoading, isError, error, refetch, verifyingCfdiId, deleteCfdiMutation,
    batchContabilizarMutation, batchDeleteMutation, verifySatMutation, verifySatBatchMutation,
    satBatchAlert, dismissSatBatchAlert, batchPartialAlert, dismissBatchPartialAlert,
    handleFileUpload, handleDrop, openContabilizarModal, openXmlViewer, handleCopyUuid,
    filteredCfdis, filteredTotals, toggleSelectAll, toggleSelectOne, handleExportCsv,
    handleExportZipSelected, onSoapDownloadSuccess, batchProgress, batchGroupingMode,
    setBatchGroupingMode, batchSegmentId, setBatchSegmentId, businessSegments, scopedCfdis,
    emitidosCount, recibidosCount, cancelledWithPolizaCfdis, handleDismissCancelledAlert,
    handleReverseCancelledPoliza, handleLocateCancelled, handleLocateInvalidExchangeRate
  } = estado;
  const index = estado.vaultIndex;
  const total = index ? (periodScope === 'ALL' ? index.year : index.month) : scopedCfdis.length;
  const matches = index?.ids.length ?? filteredCfdis.length;
  const replaced = new Set(estado.cfdis.filter(c => c.repSustituto).map(c => c.id));
  const pending = index?.pending.filter(id => !replaced.has(id)) ?? pendingCfdis.map(c => c.id);

  return (
    <div className="space-y-4">
      <CfdiAlertsBanners
        isReadOnlyClient={isReadOnlyClient}
        isPeriodLocked={isPeriodLocked}
        currentPeriod={currentPeriod}
        currentYear={currentYear}
        satBatchAlert={satBatchAlert}
        cancelledWithPolizaCount={cancelledWithPolizaCfdis.length}
        isReversingCancelled={isReversingCancelled}
        onReverseCancelledPoliza={() => void handleReverseCancelledPoliza()}
        onDismissCancelledAlert={handleDismissCancelledAlert}
        onLocateCancelled={handleLocateCancelled}
        onDismissSatBatchAlert={dismissSatBatchAlert}
        batchPartialAlert={batchPartialAlert}
        onDismissBatchPartialAlert={dismissBatchPartialAlert}
        invalidExchangeRateCount={index?.invalid ?? scopedCfdis.filter((c) => c.tipoCambioInvalido === true).length}
        onLocateInvalidExchangeRate={handleLocateInvalidExchangeRate}
      />

      <CfdiDropzoneBar
        isDragging={isDragging} setIsDragging={setIsDragging}
        isUploadingFiles={isUploadingFiles} uploadBatchProgress={uploadBatchProgress}
        handleDrop={handleDrop} fileInputRef={fileInputRef} handleFileUpload={handleFileUpload}
        pendingCfdisCount={pending.length} isPeriodLocked={isPeriodLocked} isReadOnlyClient={isReadOnlyClient}
        isBatchContabilizarPending={batchContabilizarMutation.isPending} batchProgress={batchProgress}
        batchGroupingMode={batchGroupingMode}
        onBatchContabilizarPending={() =>
          batchContabilizarMutation.mutate({ ids: pending, groupingMode: batchGroupingMode })
        }
        showSoapFielPanel={showSoapFielPanel} setShowSoapFielPanel={setShowSoapFielPanel}
        onExportCsv={handleExportCsv} onExportZip={() => void handleExportZipSelected()}
        isExportingZip={isExportingZip} hasVisibleCfdis={matches > 0}
        onOpenSimulator={() => setIsSimulatorOpen(true)}
        onOpenSatMetadata={() => setIsSatMetadataOpen(true)}
        activeCompany={activeCompany} activeCompanyId={activeCompanyId}
        currentYear={currentYear} currentPeriod={currentPeriod} onSoapDownloadSuccess={onSoapDownloadSuccess}
        tab={tab} setTab={setTab} totalCfdisCount={total}
        emitidosCount={emitidosCount} recibidosCount={recibidosCount}
      />

      <CfdiBatchActionBar
        selectedCfdiIds={selectedCfdiIds}
        onClearSelection={() => setSelectedCfdiIds(new Set())}
        isBatchContabilizarPending={batchContabilizarMutation.isPending}
        batchProgress={batchProgress}
        batchGroupingMode={batchGroupingMode}
        onChangeBatchGroupingMode={setBatchGroupingMode}
        businessSegments={businessSegments}
        batchSegmentId={batchSegmentId}
        onChangeBatchSegmentId={setBatchSegmentId}
        onBatchContabilizarSelected={() => setIsBatchPreviewOpen(true)}
        isVerifySatBatchPending={verifySatBatchMutation.isPending}
        onVerifySatBatchSelected={() => verifySatBatchMutation.mutate(Array.from(selectedCfdiIds))}
        isExportZipPending={isExportingZip}
        onExportZipSelected={() => void handleExportZipSelected()}
        isBatchDeletePending={batchDeleteMutation.isPending}
        onBatchDeleteSelected={() => batchDeleteMutation.mutate(Array.from(selectedCfdiIds))}
        isPeriodLocked={isPeriodLocked}
        isReadOnlyClient={isReadOnlyClient}
      />

      {estado.consultaPago.soloConsulta && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">
          <p role="status">
            <strong>{MESES_SAT[currentPeriod - 1]?.nombre} {currentYear} · Solo consulta.</strong>{' '}
            Para editar, cambia el periodo activo en la barra superior.
          </p>
          <Button variant="secondary" size="sm" onClick={() => setPeriodScope('CURRENT')}>
            Volver al periodo activo P{String(estado.consultaPago.activePeriod).padStart(2, '0')}
          </Button>
        </div>
      )}
      <CfdiFilterBar
        periodScope={periodScope} setPeriodScope={setPeriodScope}
        currentPeriod={currentPeriod} currentYear={currentYear}
        countInCurrentPeriod={countInCurrentPeriod} totalCfdisCount={total} allYearCount={countInCurrentYear}
        tab={tab} searchQuery={searchQuery} setSearchQuery={setSearchQuery}
        tipoFilter={tipoFilter} setTipoFilter={setTipoFilter} metodoFilter={metodoFilter} setMetodoFilter={setMetodoFilter}
        statusSatFilter={statusSatFilter} setStatusSatFilter={setStatusSatFilter}
        formaPagoFilter={formaPagoFilter} setFormaPagoFilter={setFormaPagoFilter}
        filteredCount={matches} onResetFilters={resetFilters}
      />

      <SectionCard id="cfdi-table-wrapper" className="p-0! overflow-x-clip" bodyClassName="mt-0!">
        {isError ? (
          <div role="alert">
            <EmptyState
              tone="red"
              icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
              title="Error al cargar la Bóveda Digital ADD"
              description={toFriendlyErrorMessage(error, 'Error de conexión con el servidor contable.')}
              actions={
                <Button variant="primary" onClick={() => void refetch()} leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}>
                  Reintentar
                </Button>
              }
            />
          </div>
        ) : (
          <CfdiTable key={estado.vaultWindow?.key} vaultWindow={estado.vaultWindow}
            filteredCfdis={filteredCfdis}
            totalPeriodCfdisCount={total}
            isLoading={isLoading}
            selectedCfdiIds={selectedCfdiIds}
            toggleSelectAll={toggleSelectAll}
            toggleSelectOne={toggleSelectOne}
            copiedUuid={copiedUuid}
            handleCopyUuid={handleCopyUuid}
            onPreviewInvoice={(cfdi) => setPreviewInvoiceCfdi(cfdi)}
            verMesPago={estado.consultaPago.verMesPago}
            onOpenContabilizarModal={openContabilizarModal}
            onOpenXmlViewer={openXmlViewer}
            onVerifySat={(id) => verifySatMutation.mutate(id)}
            isVerifySatPending={verifySatMutation.isPending}
            verifyingCfdiId={verifyingCfdiId}
            confirmDeleteCfdiId={confirmDeleteCfdiId}
            setConfirmDeleteCfdiId={setConfirmDeleteCfdiId}
            onConfirmDelete={(id) => deleteCfdiMutation.mutate(id)}
            isDeletePending={deleteCfdiMutation.isPending}
            isPeriodLocked={isPeriodLocked}
            isReadOnlyClient={isReadOnlyClient}
            filteredTotals={filteredTotals}
            hasActiveFilters={hasActiveFilters}
            hasSecondaryFilters={hasSecondaryFilters}
            sortField={sortField}
            sortDir={sortDir}
            onToggleSort={toggleSort}
            tab={tab}
            periodScope={periodScope}
            currentYear={currentYear}
            countInCurrentYear={countInCurrentYear}
            onViewAllYear={() => setPeriodScope('ALL')}
            onResetFilters={resetFilters}
            onOpenSatDownload={() => {
              setShowSoapFielPanel(true);
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  document.getElementById('sat-soap-fiel-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                });
              });
            }}
            onUploadXmlClick={() => fileInputRef.current?.click()}
          />
        )}
      </SectionCard>

      <DialogosDeComprobantes {...estado} />
    </div>
  );
}
