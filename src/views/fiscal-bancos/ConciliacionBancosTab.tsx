import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import type { BankPeriod } from '../../lib/bank-review';
import { apiClient } from '../../lib/api-client';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { AccountWithBalance, BankReconciliationResponse, ReconciliationFormulaData } from '../../shared/types';
import { useBankCsvMapperState } from './BankCsvMapperModal';
import { useConciliacionSearch } from './useConciliacionFilters';
import { useConciliacionTabActions } from './useConciliacionTabActions';
import { ConciliacionContenido } from './ConciliacionContenido';

export interface ConciliacionBancosTabProps {
  actor?: string;
  statementScope?: BankPeriod;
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
  requiresReview?: boolean;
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

export function usePanelConciliacion(props: ConciliacionBancosTabProps) {
  const {
    effectiveBankId, setSelectedBankId, bankAccounts, onOpenLedger,
    csvInputRef, isPeriodLocked, isReadOnlyClient: isReadOnlyClientProp = false, addBankModalRef,
    requiresReview: pilotReview, onAutoMatch, isAutoMatchPending, isLoadingRecon, isErrorRecon,
    errorRecon, onRetryRecon, reconData, reconFormula,
    isCreatePolizaPending, onUnmatchBankLine, isUnmatchPending, activeBankLineId = null
  } = props;

  const { activeCompanyId, activeCompany, isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const navigate = useNavigate();
  const isReadOnly = Boolean(isReadOnlyClientProp) || isReadOnlyClient || isReadOnlySupportMode;
  const requiresReview = pilotReview || bankAccounts.some(a => a.bankEligibility !== undefined || a.bankChoiceRequired);
  const isWriteLocked = isPeriodLocked || isReadOnly || !effectiveBankId;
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

  const refreshing = useIsFetching({ queryKey: ['bank-reconciliation', companyId, effectiveBankId, year, period] }) > 0;
  const actions = useConciliacionTabActions({
    refreshing,
    companyId,
    individualOnly: pilotReview,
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

  return {
    props, refreshing, effectiveBankId, setSelectedBankId, bankAccounts, onOpenLedger, csvInputRef,
    isPeriodLocked, addBankModalRef, requiresReview, onAutoMatch, isAutoMatchPending, isLoadingRecon,
    isErrorRecon, errorRecon, onRetryRecon, reconData, reconFormula, isCreatePolizaPending,
    onUnmatchBankLine, isUnmatchPending, activeBankLineId, navigate, isReadOnly,
    isWriteLocked, queryClient, toast, bankPdfModalRef, showOnlyPending, setShowOnlyPending,
    isAddLineOpen, setIsAddLineOpen, isPdfModalOpen, setIsPdfModalOpen, companyId, year,
    period, csvMapper, allAccounts, actions, selectedLineIdSet, selectedLines, selectedLine,
    selectedBookIdSet, selectedBookMovs, selectedBookMov, hasMixedBankDirections,
    isDepositLine, selectedLinesTotalCents, selectedBooksSum, highlightAmount, manualDiff,
    searchQuery, setSearchQuery
  };
}

export function ConciliacionBancosTab(props: ConciliacionBancosTabProps) {
  const estado = usePanelConciliacion(props);
  return <ConciliacionContenido {...estado} />;
}
