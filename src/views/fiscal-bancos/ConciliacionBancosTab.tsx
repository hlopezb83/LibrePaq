import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Landmark, Link2, RefreshCw } from 'lucide-react';
import { AlertBanner, Button, EmptyState, Kbd, LoadingState } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { AccountWithBalance, BankReconciliationResponse, ReconciliationFormulaData } from '../../shared/types';
import { AddBankStatementLineModal } from './AddBankStatementLineModal';
import { BankBookMovementsTable } from './BankBookMovementsTable';
import { BankCsvMapperModal, useBankCsvMapperState } from './BankCsvMapperModal';
import { BankLinePolizaModal } from './BankLinePolizaModal';
import { BankPdfImportModal } from './BankPdfImportModal';
import { BankStatementTable } from './BankStatementTable';
import { ConciliacionArithmeticCard } from './ConciliacionArithmeticCard';
import { ConciliacionN1Panel } from './ConciliacionN1Panel';
import { ConciliacionToolbar } from './ConciliacionToolbar';
import { useConciliacionSearch } from './useConciliacionFilters';
import { useConciliacionTabActions } from './useConciliacionTabActions';

export interface ConciliacionBancosTabProps {
  effectiveBankId: string;
  setSelectedBankId: (id: string) => void;
  bankAccounts: AccountWithBalance[];
  onOpenLedger: (id: string) => void;
  csvInputRef: React.RefObject<HTMLInputElement | null>;
  onCsvUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onCsvFile?: (file: File) => void | Promise<void>;
  isCsvUploading?: boolean;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  addBankModalRef: React.RefObject<HTMLDialogElement | null>;
  onAutoMatch: () => void;
  isAutoMatchPending: boolean;
  isLoadingRecon: boolean;
  isErrorRecon?: boolean;
  errorRecon?: unknown;
  onRetryRecon?: () => void;
  reconData: BankReconciliationResponse | null | undefined;
  reconFormula: ReconciliationFormulaData | null;
  onCreatePolizaFromBank: (lineId: string) => void;
  isCreatePolizaPending: boolean;
  onUnmatchBankLine: (lineId: string, options?: { onSettled?: () => void }) => void;
  isUnmatchPending: boolean;
  activeBankLineId?: string | null;
  bFecha: string;
  setBFecha: (d: string) => void;
  bRef: string;
  setBRef: (r: string) => void;
  bDesc: string;
  setBDesc: (d: string) => void;
  bTipo: 'CARGO' | 'ABONO';
  setBTipo: (t: 'CARGO' | 'ABONO') => void;
  bMonto: number;
  setBMonto: (m: number) => void;
  onAddBankLineSubmit: (e: React.FormEvent) => void;
  isAddBankLinePending: boolean;
}

export function ConciliacionBancosTab(props: ConciliacionBancosTabProps) {
  const {
    effectiveBankId, setSelectedBankId, bankAccounts, onOpenLedger,
    csvInputRef, isPeriodLocked, isReadOnlyClient: isReadOnlyClientProp = false, addBankModalRef,
    onAutoMatch, isAutoMatchPending, isLoadingRecon, isErrorRecon,
    errorRecon, onRetryRecon, reconData, reconFormula,
    isCreatePolizaPending, onUnmatchBankLine, isUnmatchPending, activeBankLineId = null
  } = props;

  const { activeCompanyId, activeCompany, isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const navigate = useNavigate();
  const isReadOnly = Boolean(isReadOnlyClientProp) || isReadOnlyClient || isReadOnlySupportMode;
  const isWriteLocked = isPeriodLocked || isReadOnly;
  const queryClient = useQueryClient();
  const toast = useToast();
  const bankPdfModalRef = useRef<HTMLDialogElement | null>(null);
  const [showOnlyPending, setShowOnlyPending] = useState(false);
  const [isAddLineOpen, setIsAddLineOpen] = useState(false);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);

  const companyId = reconData?.account.companyId || activeCompanyId;
  const year = reconData?.ejercicio ?? activeCompany?.currentYear;
  const period = reconData?.periodo ?? activeCompany?.currentPeriod;
  const csvMapper = useBankCsvMapperState({ companyId, accountId: effectiveBankId, year, period, isWriteLocked });

  useEffect(() => {
    setShowOnlyPending(false);
    setIsAddLineOpen(false);
    setIsPdfModalOpen(false);
  }, [companyId, effectiveBankId, year, period]);

  const { data: allAccounts = [] } = useQuery({
    queryKey: ['accounts', companyId, year, period],
    queryFn: () => apiClient.getAccounts(companyId, year, period),
    enabled: Boolean(companyId)
  });

  const actions = useConciliacionTabActions({
    companyId,
    companyName: activeCompany?.name ?? 'Empresa',
    companyRfc: activeCompany?.rfc ?? 'XAXX010101000',
    effectiveBankId,
    year,
    period,
    isWriteLocked,
    reconData,
    reconFormula
  });

  const selectedLineIdSet = new Set(actions.selectedLineIds);
  const selectedLines =
    reconData?.statementLines.filter((l) => selectedLineIdSet.has(l.id) && !l.matchedMovementId) ?? [];
  const selectedLine = selectedLines[0] ?? null;
  const selectedBookIdSet = new Set(actions.selectedBookMovIds);
  const selectedBookMovs =
    reconData?.bookMovements.filter((b) => selectedBookIdSet.has(b.movementId) && !b.isMatched) ?? [];
  const selectedBookMov = selectedBookMovs[0] ?? null;
  const hasDepositLine = selectedLines.some((l) => l.abonoBanco > 0 && l.cargoBanco === 0);
  const hasWithdrawalLine = selectedLines.some((l) => l.cargoBanco > 0 && l.abonoBanco === 0);
  const hasMixedBankDirections = hasDepositLine && hasWithdrawalLine;
  const isDepositLine = Boolean(selectedLines.length > 0 && hasDepositLine && !hasWithdrawalLine);
  const selectedLinesTotalCents = selectedLines.reduce(
    (sum, l) => sum + toCents(l.cargoBanco > 0 ? l.cargoBanco : l.abonoBanco),
    0
  );
  const selectedBooksSignedCents = selectedBookMovs.reduce((sum, b) => {
    const cCents = toCents(b.cargoContable);
    const aCents = toCents(b.abonoContable);
    return sum + (selectedLines.length > 0 ? (isDepositLine ? cCents - aCents : aCents - cCents) : (cCents - aCents));
  }, 0);
  const selectedBooksSum = selectedLines.length > 0 ? fromCents(selectedBooksSignedCents) : fromCents(Math.abs(selectedBooksSignedCents));
  const highlightAmount = selectedLines.length > 0 && !hasMixedBankDirections ? fromCents(selectedLinesTotalCents) : null;
  const manualDiff = highlightAmount !== null ? Math.abs(fromCents(toCents(selectedBooksSum) - toCents(highlightAmount))) : 0;
  const { searchQuery, setSearchQuery } = useConciliacionSearch(companyId, effectiveBankId, year, period);

  useEffect(() => {
    if (selectedLines.length === 0 && selectedBookMovs.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      actions.clearLineIds(); actions.clearBookMovIds();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedLines.length, selectedBookMovs.length, actions.clearLineIds, actions.clearBookMovIds]);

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

      {(selectedLines.length > 0 || selectedBookMovs.length > 0) && !isWriteLocked && (
        <AlertBanner
          tone={hasMixedBankDirections ? 'warning' : 'blue'}
          liveMode="status"
          icon={<Link2 className="w-4 h-4" aria-hidden="true" />}
          className="sticky bottom-3 z-20 shadow-md"
          action={
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => { actions.clearLineIds(); actions.clearBookMovIds(); }}
                title="Cancelar selección actual (Esc)"
              >
                <span>Limpiar Selección</span>
                <Kbd className="hidden sm:inline-flex">Esc</Kbd>
              </Button>
              {selectedLines.length > 0 && selectedBookMovs.length > 0 && (
                <Button
                  variant="primary" size="sm"
                  loading={actions.manualMatchMutation.isPending}
                  disabled={hasMixedBankDirections || manualDiff > 0.05}
                  onClick={() => actions.manualMatchMutation.mutate({ lineIds: selectedLines.map((l) => l.id), movementIds: selectedBookMovs.map((b) => b.movementId) })}
                  leftIcon={<Link2 className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  {actions.manualMatchMutation.isPending ? 'Conciliando...'
                    : selectedLines.length > 1 ? `Conciliar N:M (${selectedLines.length}×${selectedBookMovs.length})`
                    : selectedBookMovs.length > 1 ? `Conciliar N:1 (${selectedBookMovs.length})` : 'Conciliar Seleccionados'}
                </Button>
              )}
            </div>
          }
        >
          {selectedLines.length > 0 && selectedBookMovs.length > 0 ? (
            <>
              <strong>
                Paso 2 — Cruce Manual {selectedLines.length > 1 ? `N:M (${selectedLines.length}×${selectedBookMovs.length})` : selectedBookMovs.length > 1 ? `N:1 (${selectedBookMovs.length} partidas)` : '1:1'}:
              </strong>{' '}
              Banco <span className="font-mono">{selectedLines.length === 1 ? selectedLine?.referencia : `${selectedLines.length} partidas`}</span>{' '}
              (<span className="font-mono tabular-nums">{formatCurrency(highlightAmount ?? fromCents(selectedLinesTotalCents))}</span>) ↔ Libros{' '}
              <span className="font-mono">{selectedBookMovs.length === 1 ? selectedBookMov?.polizaFolio : `${selectedBookMovs.length} pólizas`}</span>{' '}
              (<span className="font-mono tabular-nums">{formatCurrency(selectedBooksSum)}</span>)
              {hasMixedBankDirections ? (
                <span className="ml-2 font-semibold text-red-700">· No mezcles cargos y abonos bancarios</span>
              ) : manualDiff > 0.05 ? (
                <span className="ml-2 font-semibold font-mono tabular-nums text-red-700">· Diferencia: {formatCurrency(manualDiff)} (máx. ±$0.05)</span>
              ) : null}
            </>
          ) : selectedLines.length > 0 ? (
            <>
              <strong>Paso 1 de 2:</strong>{' '}
              {selectedLines.length === 1 ? `Partida bancaria ${selectedLine?.referencia}` : `${selectedLines.length} partidas bancarias`}{' '}
              (<span className="font-mono tabular-nums">{formatCurrency(fromCents(selectedLinesTotalCents))}</span>) seleccionada(s).
              {hasMixedBankDirections ? (
                <span className="ml-2 font-semibold text-red-700">No mezcles cargos y abonos bancarios en una misma selección.</span>
              ) : (
                <> Ahora selecciona una o varias partidas en <strong>2. Movimientos Contables en Libros</strong>.</>
              )}
            </>
          ) : (
            <>
              <strong>Paso 1 de 2:</strong> {selectedBookMovs.length === 1 ? `Movimiento ${selectedBookMov?.polizaFolio}` : `${selectedBookMovs.length} movimientos en libros`} (<span className="font-mono tabular-nums">{formatCurrency(selectedBooksSum)}</span>) seleccionado(s). Ahora haz clic en la partida bancaria correspondiente en <strong>1. Estado de Cuenta Bancario</strong>.
            </>
          )}
        </AlertBanner>
      )}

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
