import type { BankReconciliationResponse, CfdiDocument, DashboardSummary, DashboardTrialBalanceSummary } from '../../shared/types';
import { type AuditCardTone } from './DashboardAuditCard';
import type { EfosDashboardSummary } from '../../lib/services/dashboard.helpers';
import { EstadoDeCierre } from './EstadoDeCierre';

export interface DashboardAuditBarProps {
  mesActualNombre: string;
  companyYear: number;
  kpis: DashboardSummary['kpis'];
  isBankReconciled: boolean;
  bankRec: BankReconciliationResponse | null | undefined;
  isBankRecLoading?: boolean;
  isBankRecError?: boolean;
  isTrialBalanced: boolean;
  trialBalanceSummary: DashboardTrialBalanceSummary | null | undefined;
  pendingCfdis: CfdiDocument[];
  efosSummary?: EfosDashboardSummary;
  isBatchAutoPolizaPending: boolean;
  isSingleAutoPolizaPending?: boolean;
  onBatchAutoPoliza: (ids: string[]) => void;
  isPeriodLocked?: boolean;
  isReadOnly?: boolean;
}

export function useControlesDeCierre({
  mesActualNombre,
  companyYear,
  kpis,
  isBankReconciled,
  bankRec,
  isBankRecLoading = false,
  isBankRecError = false,
  isTrialBalanced,
  trialBalanceSummary,
  pendingCfdis,
  efosSummary,
  isBatchAutoPolizaPending,
  isSingleAutoPolizaPending = false,
  onBatchAutoPoliza,
  isPeriodLocked = false,
  isReadOnly = false
}: DashboardAuditBarProps) {
  const hasActivity = kpis.totalPolizasPeriodo > 0 || kpis.cfdisTotalesPeriodo > 0;
  const hasBankActivity = Boolean(
    bankRec && (bankRec.statementLines.length > 0 || bankRec.bookMovements.length > 0)
  );
  const isTruncatedPending =
    pendingCfdis.length > 0 && kpis.cfdisPendientesContabilizar > pendingCfdis.length;
  const efosCount = efosSummary?.efosCount ?? 0;

  const addTone: AuditCardTone =
    kpis.cfdisPendientesContabilizar > 0
      ? 'warning'
      : kpis.cfdisTotalesPeriodo === 0
      ? 'neutral'
      : 'success';

  const bankTone: AuditCardTone =
    isBankRecLoading || isBankRecError || !hasBankActivity
      ? 'neutral'
      : !isBankReconciled
      ? 'warning'
      : 'success';

  const trialTone: AuditCardTone = !isTrialBalanced
    ? 'danger'
    : !hasActivity
    ? 'neutral'
    : 'success';

  return {
    mesActualNombre, companyYear, kpis, isBankReconciled, bankRec, isBankRecLoading,
    isBankRecError, isTrialBalanced, trialBalanceSummary, pendingCfdis,
    isBatchAutoPolizaPending, isSingleAutoPolizaPending, onBatchAutoPoliza, isPeriodLocked,
    isReadOnly, hasActivity, hasBankActivity, isTruncatedPending, efosCount, addTone,
    bankTone, trialTone
  };
}

export function DashboardAuditBar(props: DashboardAuditBarProps) {
  const estado = useControlesDeCierre(props);
  return <EstadoDeCierre {...estado} />;
}
