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
  const auxiliar = useAccountLedger(companyId, accountId, onClose);
  const { currentPeriod, effectiveFrom, effectiveTo } = auxiliar;

  const activePreset: RangePresetValue =
    effectiveFrom === currentPeriod && effectiveTo === currentPeriod
      ? 'CURRENT'
      : effectiveFrom === 1 && effectiveTo === currentPeriod
      ? 'YTD'
      : effectiveFrom === 1 && effectiveTo === 13
      ? 'FULL_YEAR'
      : 'CUSTOM';

  return {
    accountId, ...auxiliar, activePreset
  };
}

export function AccountLedgerModal(props: AccountLedgerModalProps) {
  const estado = useVistaAuxiliar(props);
  return <VistaAuxiliar {...estado} />;
}
