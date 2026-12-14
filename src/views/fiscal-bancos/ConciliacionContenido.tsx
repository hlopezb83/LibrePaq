import { AlertCircle, Landmark, RefreshCw } from 'lucide-react';
import { Button, EmptyState, LoadingState } from '../../components/ui';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { AddBankStatementLineModal } from './AddBankStatementLineModal';
import { BankBookMovementsTable } from './BankBookMovementsTable';
import { BankCsvMapperModal } from './BankCsvMapperModal';
import { BankLinePolizaModal } from './BankLinePolizaModal';
import { BankPdfImportModal } from './BankPdfImportModal';
import { BankStatementTable } from './BankStatementTable';
import { ConciliacionArithmeticCard } from './ConciliacionArithmeticCard';
import { ConciliacionN1Panel } from './ConciliacionN1Panel';
import { ConciliacionToolbar } from './ConciliacionToolbar';
import type { usePanelConciliacion } from './ConciliacionBancosTab';
import { ConciliacionSeleccion } from './ConciliacionSeleccion';

export function ConciliacionContenido(estado: ReturnType<typeof usePanelConciliacion>) {
  const {
    props, effectiveBankId, setSelectedBankId, bankAccounts, onOpenLedger, csvInputRef,
    isPeriodLocked, addBankModalRef, onAutoMatch, isAutoMatchPending, isLoadingRecon,
    isErrorRecon, errorRecon, onRetryRecon, reconData, reconFormula, isCreatePolizaPending,
    onUnmatchBankLine, isUnmatchPending, activeBankLineId, navigate, isReadOnly,
    isWriteLocked, queryClient, toast, bankPdfModalRef, showOnlyPending, setShowOnlyPending,
    isAddLineOpen, setIsAddLineOpen, isPdfModalOpen, setIsPdfModalOpen, companyId, year,
    period, csvMapper, allAccounts, actions, selectedLineIdSet, selectedLines,
    selectedBookIdSet, hasMixedBankDirections, isDepositLine, highlightAmount, searchQuery,
    setSearchQuery
  } = estado;

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <ConciliacionToolbar
        effectiveBankId={effectiveBankId}
        setSelectedBankId={setSelectedBankId}
        bankAccounts={bankAccounts}
        onOpenLedger={onOpenLedger}
        showOnlyPending={showOnlyPending}
        onTogglePending={() => setShowOnlyPending((p) => !p)}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        csvInputRef={csvInputRef}
        onCsvUpload={csvMapper.handleFileChange}
        onCsvFile={csvMapper.openFile}
        isCsvUploading={props.isCsvUploading || csvMapper.isImporting}
        onOpenPdfImport={() => setIsPdfModalOpen(true)}
        onOpenAddLine={() => setIsAddLineOpen(true)}
        onExportExcel={() => void actions.handleExportExcel()}
        isExportingExcel={actions.isExportingExcel}
        onPrintPdf={actions.handlePrintPdf}
        canExport={Boolean(reconData && reconFormula)}
        onProposeN1={() => void actions.handleProposeN1()}
        isSearchingN1={actions.isSearchingN1}
        isApplyingN1={actions.isApplyingN1}
        onAutoMatch={onAutoMatch}
        isAutoMatchPending={isAutoMatchPending}
        isWriteLocked={isWriteLocked}
        isReadOnly={isReadOnly}
      />

      <ConciliacionN1Panel
        proposals={actions.n1Proposals}
        isApplying={actions.isApplyingN1}
        isLocked={isWriteLocked}
        onDiscardAll={() => actions.setN1Proposals([])}
        onRemoveProposal={(bankLineId) => actions.setN1Proposals((prev) => prev.filter((item) => item.bankLineId !== bankLineId))}
        onApplyAll={() => void actions.handleApplyN1()}
      />

      <ConciliacionSeleccion estado={estado} />

      {isErrorRecon ? (
        <div role="alert" className="max-w-lg mx-auto my-8">
          <EmptyState
            variant="card"
            tone="red"
            icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
            title="Error al cargar la conciliación bancaria"
            description={toFriendlyErrorMessage(errorRecon, 'Error de conexión al servidor contable.')}
            actions={
              onRetryRecon && (
                <Button variant="primary" onClick={onRetryRecon} leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}>
                  Reintentar
                </Button>
              )
            }
          />
        </div>
      ) : bankAccounts.length === 0 && !isLoadingRecon ? (
        <div className="max-w-lg mx-auto my-8">
          <EmptyState
            variant="card"
            tone="blue"
            icon={<Landmark className="w-6 h-6" aria-hidden="true" />}
            title="No hay cuentas bancarias (102-*) registradas"
            description="Da de alta al menos una cuenta bancaria afectable en el Catálogo de Cuentas para iniciar la conciliación."
            actions={<Button variant="primary" onClick={() => void navigate({ to: '/cuentas' })}>Ir a Catálogo de Cuentas</Button>}
          />
        </div>
      ) : isLoadingRecon || !reconData || !reconFormula ? (
        <LoadingState title="Cargando estado de cuenta bancario y movimientos contables..." />
      ) : (
        <>
          <ConciliacionArithmeticCard reconData={reconData} reconFormula={reconFormula} bankStatementFinalBalance={actions.bankStatementBalance} bankBalanceDraft={actions.bankBalanceDraft} hasCapturedBankBalance={actions.hasCapturedBankBalance} closureSaveStatus={actions.closureSaveStatus} onBankBalanceDraftChange={actions.handleBankBalanceChange} isLocked={isWriteLocked} />
          <BankStatementTable
            reconData={reconData} isPeriodLocked={isPeriodLocked} isReadOnlyClient={isReadOnly}
            isCreatePolizaPending={isCreatePolizaPending || actions.customCreatePolizaMutation.isPending}
            onCreatePolizaFromBank={(lineId) => actions.setPolizaModalLine(reconData.statementLines.find((l) => l.id === lineId) ?? null)}
            isUnmatchPending={isUnmatchPending} onUnmatchBankLine={onUnmatchBankLine}
            onDeleteBankLine={(lineId, options) => actions.deleteBankLineMutation.mutate(lineId, options)}
            isDeletePending={actions.deleteBankLineMutation.isPending} showOnlyPending={showOnlyPending}
            searchQuery={searchQuery} onClearSearch={() => setSearchQuery('')}
            selectedLineIds={selectedLineIdSet} onToggleLine={actions.toggleLineId}
            activeBankLineId={actions.customCreatePolizaMutation.isPending ? (actions.customCreatePolizaMutation.variables?.lineId ?? null) : activeBankLineId}
            onTriggerCsvImport={() => csvInputRef.current?.click()} onOpenPdfImport={() => setIsPdfModalOpen(true)}
            onOpenAddLine={() => setIsAddLineOpen(true)} onClearPendingFilter={() => setShowOnlyPending(false)}
          />
          <BankBookMovementsTable
            reconData={reconData} showOnlyPending={showOnlyPending} highlightAmount={highlightAmount}
            searchQuery={searchQuery} onClearSearch={() => setSearchQuery('')}
            selectedBankDirection={selectedLines.length > 0 && !hasMixedBankDirections ? (isDepositLine ? 'DEPOSIT' : 'WITHDRAWAL') : null}
            isWriteLocked={isWriteLocked} selectedBookMovementIds={selectedBookIdSet} onToggleBookMovement={actions.toggleBookMovId}
          />
        </>
      )}

      <BankLinePolizaModal
        line={actions.polizaModalLine} accounts={allAccounts.length > 0 ? allAccounts : bankAccounts}
        currentBankAccountId={effectiveBankId} isSubmitting={actions.customCreatePolizaMutation.isPending}
        onClose={() => actions.setPolizaModalLine(null)} onSubmit={(lineId, options) => actions.customCreatePolizaMutation.mutate({ lineId, options })}
      />

      <AddBankStatementLineModal
        addBankModalRef={addBankModalRef}
        isOpen={isAddLineOpen}
        onClose={() => setIsAddLineOpen(false)}
        bFecha={props.bFecha} setBFecha={props.setBFecha} bRef={props.bRef} setBRef={props.setBRef}
        bDesc={props.bDesc} setBDesc={props.setBDesc} bTipo={props.bTipo} setBTipo={props.setBTipo}
        bMonto={props.bMonto} setBMonto={props.setBMonto} onAddBankLineSubmit={props.onAddBankLineSubmit}
        isAddBankLinePending={props.isAddBankLinePending} isWriteLocked={isWriteLocked}
        activeYear={year} activePeriod={period}
      />

      <BankPdfImportModal
        dialogRef={bankPdfModalRef} isOpen={isPdfModalOpen} onClose={() => setIsPdfModalOpen(false)}
        companyId={companyId} accountId={effectiveBankId}
        isPeriodLocked={isPeriodLocked} isReadOnlyClient={isReadOnly}
        onImported={(importedCompanyId) => invalidateAccountingQueries(queryClient, ['bank-reconciliation', 'dashboard'], importedCompanyId)}
        onFeedback={(msg, type) => (type === 'error' ? toast.error(msg) : toast.success(msg))}
      />
      <BankCsvMapperModal
        isOpen={Boolean(csvMapper.draft)}
        fileName={csvMapper.draft?.fileName ?? ''}
        headers={csvMapper.draft?.headers ?? []}
        rows={csvMapper.draft?.rows ?? []}
        initialMapping={csvMapper.draft?.initialMapping ?? { preset: 'AUTO', fechaCol: 0, descripcionCol: 1, referenciaCol: -1, amountMode: 'SPLIT', cargoCol: -1, abonoCol: -1, montoCol: -1 }}
        fallbackDate={csvMapper.fallbackDate}
        isSubmitting={csvMapper.isImporting}
        onClose={csvMapper.closeModal}
        onConfirmImport={csvMapper.confirmImport}
      />
    </div>
  );
}
