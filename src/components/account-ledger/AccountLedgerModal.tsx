import { useAccountLedger } from './useAccountLedger';
import { type RangePresetValue } from './rangoAuxiliar';
import { VistaAuxiliar } from './VistaAuxiliar';

interface AccountLedgerModalProps {
  companyId: string;
  accountId: string | null;
  onClose: () => void;
}

export function useVistaAuxiliar({
  companyId,
  accountId,
  onClose
}: AccountLedgerModalProps) {
  const {
    dialogRef,
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
    currentPeriod,
    mesNombre,
    periodFrom,
    setPeriodFrom,
    periodTo,
    setPeriodTo,
    effectiveFrom,
    effectiveTo,
    applyRangePreset,
    ledgerSearch,
    setLedgerSearch,
    filteredEntries,
    isExporting,
    requestDialogClose,
    handleGoToPoliza,
    handleExportCsv,
    handleExportXlsx
  } = useAccountLedger(companyId, accountId, onClose);

  const activePreset: RangePresetValue =
    effectiveFrom === currentPeriod && effectiveTo === currentPeriod
      ? 'CURRENT'
      : effectiveFrom === 1 && effectiveTo === currentPeriod
      ? 'YTD'
      : effectiveFrom === 1 && effectiveTo === 13
      ? 'FULL_YEAR'
      : 'CUSTOM';

  return {
    accountId, dialogRef, data, isLoading, isFetching, isError, error, refetch, currentPeriod,
    mesNombre, periodFrom, setPeriodFrom, periodTo, setPeriodTo, effectiveFrom, effectiveTo,
    applyRangePreset, ledgerSearch, setLedgerSearch, filteredEntries, isExporting,
    requestDialogClose, handleGoToPoliza, handleExportCsv, handleExportXlsx, activePreset
  };
}

export function AccountLedgerModal(props: AccountLedgerModalProps) {
  const estado = useVistaAuxiliar(props);
  return <VistaAuxiliar {...estado} />;
}
