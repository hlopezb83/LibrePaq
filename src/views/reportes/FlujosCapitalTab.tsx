import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { formatBalanceCutoffLabel } from '../../shared/date-utils';
import { exportExtendedStatementsXlsx } from '../../lib/excel-export';
import { apiClient } from '../../lib/api-client';
import { DEFAULT_DELIVERABLE_CONFIG, type DeliverableBrandingConfig } from '../../lib/deliverable-branding';
import { computeExtendedFinancialStatements } from '../../shared/engine/extended-statements.engine';
import type { AccountWithBalance, ClosingMovementsRecord, Company } from '../../shared/types';
import { ContenidoFlujosCapital } from './ContenidoFlujosCapital';

export type SubTabId = 'FLUJOS' | 'CAPITAL' | 'COMPARATIVO';

interface FlujosCapitalTabProps {
  company: Company;
  ejercicio: number;
  periodo?: number;
  mesNombre: string;
  trialBalance: readonly AccountWithBalance[];
  previousTrialBalance?: readonly AccountWithBalance[] | null;
  closingMovementsByAccountId?: ClosingMovementsRecord | null;
  previousClosingMovementsByAccountId?: ClosingMovementsRecord | null;
  isLoadingPrevReports?: boolean;
  onSelectAccount?: (accountId: string) => void;
  branding?: Partial<DeliverableBrandingConfig> | null;
}

export function useFlujosCapital({
  company, ejercicio, periodo, mesNombre, trialBalance, previousTrialBalance, closingMovementsByAccountId, previousClosingMovementsByAccountId, isLoadingPrevReports = false, onSelectAccount, branding
}: FlujosCapitalTabProps) {
  const toast = useToast();
  const [activeSubTab, setActiveSubTab] = useState<SubTabId>('FLUJOS');
  const [isExporting, setIsExporting] = useState(false);
  const [hideZeroRows, setHideZeroRows] = useState(true);

  const effectivePeriodo = periodo ?? company.currentPeriod ?? 12;
  const { data: loadedBranding } = useQuery({
    queryKey: ['deliverable-branding', company.id, company.organizationId ?? null, ejercicio, effectivePeriodo],
    queryFn: () => apiClient.loadDeliverableBranding(company.id, { organizationId: company.organizationId, year: ejercicio, period: effectivePeriodo }),
    enabled: Boolean(company.id) && !branding
  });
  const sig = { ...DEFAULT_DELIVERABLE_CONFIG, ...(loadedBranding ?? {}), ...(branding ?? {}) };
  const data = useMemo(
    () => computeExtendedFinancialStatements({ company, ejercicio, periodo: effectivePeriodo, currentTrialBalance: trialBalance, previousTrialBalance, currentClosingMovements: closingMovementsByAccountId, previousClosingMovements: previousClosingMovementsByAccountId }),
    [company, ejercicio, effectivePeriodo, trialBalance, previousTrialBalance, closingMovementsByAccountId, previousClosingMovementsByAccountId]
  );
  const comparativeRows = useMemo(
    () => (hideZeroRows ? data.comparative.filter((r) => Math.abs(r.currentBalance) >= 0.01 || Math.abs(r.previousBalance) >= 0.01) : data.comparative),
    [data.comparative, hideZeroRows]
  );

  const handleExport = async () => {
    setIsExporting(true);
    try {
      await exportExtendedStatementsXlsx({ data, mesNombre, branding: sig });
      toast.success('Estados financieros NIF B-2 / B-4 y Comparativo exportados en Excel (.xlsx)');
    } catch {
      toast.error('No se pudo generar el archivo Excel NIF (.xlsx)');
    } finally {
      setIsExporting(false);
    }
  };

  const { cashFlow, equityChanges } = data;
  const prevYearHeader = `Ejercicio ${ejercicio - 1}`;
  const periodBanner = formatBalanceCutoffLabel(ejercicio, effectivePeriodo, mesNombre);

  return {
    company, ejercicio, isLoadingPrevReports, onSelectAccount, activeSubTab, setActiveSubTab,
    isExporting, hideZeroRows, setHideZeroRows, data, comparativeRows, handleExport, cashFlow,
    equityChanges, prevYearHeader, periodBanner
  };
}

export function FlujosCapitalTab(props: FlujosCapitalTabProps) {
  const estado = useFlujosCapital(props);
  return <ContenidoFlujosCapital {...estado} />;
}
