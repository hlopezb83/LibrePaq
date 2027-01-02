import { UltimoCruce } from './UltimoCruce';
import { useState } from 'react';
import { verifiedMonth } from './evidenciaBancaria';
import { useEvidenciaBancaria } from './useEvidenciaBancaria';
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
import { EstadosLibreCarga, useEstadosLibreCarga } from './EstadosLibreCarga';
import { RepartoUsd } from './RepartoUsd';
import { c1, c194 } from '../../components/ui/cls';

export function ConciliacionContenido(estado: ReturnType<typeof usePanelConciliacion>) {
  const {
    props, effectiveBankId, setSelectedBankId, bankAccounts, onOpenLedger, csvInputRef,
    isPeriodLocked, addBankModalRef, requiresReview, onAutoMatch, isAutoMatchPending, isLoadingRecon,
    isErrorRecon, errorRecon, onRetryRecon, reconData, reconFormula, isCreatePolizaPending,
    onUnmatchBankLine, isUnmatchPending, activeBankLineId, navigate, isReadOnly,
    isWriteLocked, queryClient, bankPdfModalRef, showOnlyPending, setShowOnlyPending,
    isAddLineOpen, setIsAddLineOpen, isPdfModalOpen, setIsPdfModalOpen, companyId, year,
    period, csvMapper, allAccounts, actions, selectedLineIdSet, selectedLines,
    selectedBookIdSet, hasMixedBankDirections, isDepositLine, highlightAmount, searchQuery,
    setSearchQuery
  } = estado;
  const scope = isReadOnly ? undefined : props.statementScope;
  const statements = useEstadosLibreCarga(scope);
  const verified = scope && reconData && statements.query.isSuccess && !statements.query.isFetching
    ? verifiedMonth(scope, reconData, statements.query.data) : undefined;
  const evidence = useEvidenciaBancaria(isReadOnly ? undefined : reconData ?? undefined, scope, verified, props.actor);
  const last = !isReadOnly && !isErrorRecon && actions.lastMatch;
  const shared = !!scope && statements.covered;
  const usd = bankAccounts.some(a => a.id === effectiveBankId && a.currency === 'USD');
  const canDistribute = usd && requiresReview && !isReadOnly;
  const [distribution, setDistribution] = useState<{ context: string; lineId: string } | null>(null);
  const distributionContext = JSON.stringify([companyId, effectiveBankId, year, period]);

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      <ConciliacionToolbar
        hasReceipt={shared}
        refresh={onRetryRecon} refreshing={estado.refreshing}
        individualOnly={props.requiresReview}
        nominalUsd={usd}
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
        requiresReview={requiresReview}
        onAutoMatch={onAutoMatch}
        isAutoMatchPending={isAutoMatchPending}
        isWriteLocked={isWriteLocked}
        isReadOnly={isReadOnly}
      />

      {scope && <EstadosLibreCarga key={JSON.stringify(scope)} scope={scope} statements={statements}
        refresh={onRetryRecon} />}

      {usd ? <p className="rounded-lg bg-sky-50 p-3 text-sm">
        El estado muestra importes originales en USD.
        {canDistribute && ' Usa Repartir USD para aplicar un renglón a partidas aprobadas con tipo de cambio comprobado y conservar el saldo por aplicar.'}
      </p> : <>
      <ConciliacionN1Panel proposals={actions.n1Proposals}
        isApplying={actions.isApplyingN1}
        isLocked={isWriteLocked}
        onDiscardAll={() => actions.setN1Proposals([])}
        onRemoveProposal={(bankLineId) => actions.setN1Proposals((prev) => prev.filter((item) => item.bankLineId !== bankLineId))}
        onApplyAll={() => void actions.handleApplyN1()}
      />

      </>}

      {isErrorRecon ? (
        <div role="alert" className={c194}>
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
        <div className={c194}>
          <EmptyState
            variant="card"
            tone="blue"
            icon={<Landmark className="w-6 h-6" aria-hidden="true" />}
            title="Sin cuentas bancarias disponibles para este periodo"
            description="Revisa los auxiliares, su acreditación y la vigencia en el Catálogo de Cuentas."
            actions={<Button variant="primary" onClick={() => void navigate({ to: '/cuentas' })}>Ir a Catálogo de Cuentas</Button>}
          />
        </div>
      ) : !effectiveBankId ? (
        <p role="status" className="p-4">Elige una cuenta para ver su estado y revisar las posibles coincidencias.</p>
      ) : isLoadingRecon || !reconData || (!usd && !reconFormula) ? (
        <LoadingState title="Cargando estado de cuenta bancario y movimientos contables..." />
      ) : (
        <>
          {!usd && <ConciliacionArithmeticCard actor={props.actor} verified={verified} reconData={reconData} reconFormula={reconFormula} bankStatementFinalBalance={actions.bankStatementBalance} bankBalanceDraft={actions.bankBalanceDraft} hasCapturedBankBalance={actions.hasCapturedBankBalance} closureSaveStatus={actions.closureSaveStatus} onBankBalanceDraftChange={actions.handleBankBalanceChange} isLocked={isWriteLocked} />}
          {(searchQuery.trim() || showOnlyPending) && <p className={c1}>Los filtros solo afectan las tablas. La cédula incluye todos los movimientos al cierre del mes.</p>}
          {canDistribute && companyId && distribution?.context === distributionContext && (
            <RepartoUsd key={distribution.lineId} company={companyId} lineId={distribution.lineId}
              locked={isWriteLocked} onClose={() => setDistribution(null)} />
          )}
          <BankStatementTable actor={props.actor} evidence={evidence}
            reconData={reconData} isPeriodLocked={isPeriodLocked} isReadOnlyClient={isReadOnly}
            isCreatePolizaPending={isCreatePolizaPending || actions.customCreatePolizaMutation.isPending}
            onCreatePolizaFromBank={usd ? undefined : (lineId) => actions.setPolizaModalLine(reconData.statementLines.find((l) => l.id === lineId) ?? null)}
            isUnmatchPending={isUnmatchPending} onUnmatchBankLine={(id, options) => {
              if (last && last.line.id === id) actions.clearLastMatch();
              onUnmatchBankLine(id, options);
            }}
            onDeleteBankLine={shared ? undefined : (lineId, options) => actions.deleteBankLineMutation.mutate(lineId, options)}
            onDistributeUsd={canDistribute ? lineId => setDistribution({ context: distributionContext, lineId }) : undefined}
            isDeletePending={actions.deleteBankLineMutation.isPending} showOnlyPending={showOnlyPending}
            searchQuery={searchQuery} onClearSearch={() => setSearchQuery('')}
            selectedLineIds={selectedLineIdSet} onToggleLine={usd ? undefined : actions.toggleLineId}
            activeBankLineId={actions.customCreatePolizaMutation.isPending ? (actions.customCreatePolizaMutation.variables?.lineId ?? null) : activeBankLineId}
            onTriggerCsvImport={shared ? undefined : () => csvInputRef.current?.click()} onOpenPdfImport={shared ? undefined : () => setIsPdfModalOpen(true)}
            onOpenAddLine={shared ? undefined : () => setIsAddLineOpen(true)} onClearPendingFilter={() => setShowOnlyPending(false)}
          />
          {!usd && <BankBookMovementsTable
            lastMatch={last || undefined}
            reconData={reconData} showOnlyPending={showOnlyPending} highlightAmount={props.requiresReview && selectedLines.length > 1 ? null : highlightAmount}
            searchQuery={searchQuery} onClearSearch={() => setSearchQuery('')}
            selectedBankDirection={selectedLines.length > 0 && !hasMixedBankDirections ? (isDepositLine ? 'DEPOSIT' : 'WITHDRAWAL') : null}
            isWriteLocked={isWriteLocked} selectedBookMovementIds={selectedBookIdSet} onToggleBookMovement={actions.toggleBookMovId}
          />}
        </>
      )}

      {last && !selectedLines.length && !selectedBookIdSet.size && <UltimoCruce props={props} actions={actions} />}
      {!usd && !isErrorRecon && !isLoadingRecon && reconData && <ConciliacionSeleccion estado={estado} />}

      <BankLinePolizaModal
        evidence={evidence} line={usd || isWriteLocked ? null : actions.polizaModalLine} accounts={allAccounts.length > 0 ? allAccounts : bankAccounts}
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
