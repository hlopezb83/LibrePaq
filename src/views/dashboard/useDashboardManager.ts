import { useMemo, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useUIModal } from '../../context/UIModalContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { computeDashboardCashCoverage } from '../../shared/engine/dashboard.engine';
import { MESES_SAT } from '../../shared/sat-constants';
import { formatCfdiBatchError } from '../../lib/services/cfdi-display.helpers';
import {
  aggregateBankReconciliations,
  computeDashboardTrialBalanceSummary,
  computeEfosDashboardSummary,
  resolveLedgerAccountId
} from './dashboardHelpers';

function withLockedMutate<TData, TError, TVars, TContext>(
  mut: UseMutationResult<TData, TError, TVars, TContext>,
  lock: ReturnType<typeof useSubmitLock>
): UseMutationResult<TData, TError, TVars, TContext> {
  const mutate: UseMutationResult<TData, TError, TVars, TContext>['mutate'] = (...args) => {
    void lock.runLocked(() => mut.mutateAsync(...args).catch(() => undefined));
  };
  return { ...mut, mutate };
}

export function useDashboardManager() {
  const { activeCompany, activeCompanyId, updatePeriod, isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnly = isReadOnlyClient || isReadOnlySupportMode;
  const queryClient = useQueryClient();
  const toast = useToast();
  const { openLedger, openDeliverables } = useUIModal();
  const autoPolizaLock = useSubmitLock();
  const batchPolizaLock = useSubmitLock();

  const currentYear = activeCompany?.currentYear;
  const currentPeriod = activeCompany?.currentPeriod;

  const {
    data,
    isLoading: isDashboardLoading,
    isError: isDashboardError,
    isFetching: isDashboardFetching,
    error: dashboardError,
    refetch: refetchDashboard
  } = useQuery({
    queryKey: ['dashboard', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getDashboard(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });

  const {
    data: accounts = [],
    isLoading: isAccountsLoading,
    isError: isAccountsError,
    isFetching: isAccountsFetching,
    error: accountsError,
    refetch: refetchAccounts
  } = useQuery({
    queryKey: ['accounts', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getAccounts(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });

  const { data: thirdParties = [] } = useQuery({
    queryKey: ['third-parties', activeCompanyId],
    queryFn: () => apiClient.getThirdParties(activeCompanyId),
    enabled: Boolean(activeCompanyId)
  });

  const bankAccountIds = useMemo(() => {
    const list = accounts.filter((a) => a.isAffectable && a.code.startsWith('102')).map((a) => a.id);
    return list.length > 0 ? list : [`${activeCompanyId}_102-01-001`];
  }, [accounts, activeCompanyId]);

  const {
    data: bankRec,
    isLoading: isBankRecLoading,
    isError: isBankRecError,
    isFetching: isBankRecFetching,
    refetch: refetchBankRec
  } = useQuery({
    queryKey: ['bank-reconciliation', activeCompanyId, bankAccountIds, currentYear, currentPeriod],
    queryFn: async () => {
      const settled = await Promise.allSettled(
        bankAccountIds.map((id) =>
          apiClient.getBankReconciliation(activeCompanyId, id, currentYear, currentPeriod)
        )
      );
      const fulfilled = settled
        .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof apiClient.getBankReconciliation>>> => r.status === 'fulfilled')
        .map((r) => r.value);
      if (fulfilled.length === 0) {
        const firstErr = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        throw firstErr?.reason ?? new Error('No se pudo consultar la conciliación bancaria.');
      }
      return aggregateBankReconciliations(fulfilled);
    },
    enabled: Boolean(activeCompanyId && bankAccountIds.length > 0)
  });

  const { data: periodLock } = useQuery({
    queryKey: ['period-lock', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getPeriodLock(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId && currentYear && currentPeriod)
  });
  const isPeriodLocked = Boolean(periodLock?.isLocked);

  const { data: fiscalWorkpaper } = useQuery({
    queryKey: ['fiscal-workpaper', activeCompanyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getFiscalWorkpaper(activeCompanyId, currentYear, currentPeriod),
    enabled: Boolean(activeCompanyId)
  });

  const isLoading = isDashboardLoading || isAccountsLoading;
  const isError = isDashboardError || isAccountsError;
  const error = dashboardError ?? accountsError;
  const isFetching = isDashboardFetching || isAccountsFetching || isBankRecFetching;

  const refetch = useCallback(async () => {
    await Promise.all([refetchDashboard(), refetchAccounts(), refetchBankRec()]);
  }, [refetchDashboard, refetchAccounts, refetchBankRec]);

  const handleOpenLedgerByCode = useCallback(
    (codeOrId: string) => {
      openLedger(resolveLedgerAccountId(codeOrId, accounts));
    },
    [accounts, openLedger]
  );

  const trialBalanceSummary = useMemo(
    () => computeDashboardTrialBalanceSummary(accounts),
    [accounts]
  );

  const autoPolizaMutation = useMutation({
    mutationFn: (cfdiId: string) => {
      if (isReadOnly) {
        throw new Error('Modo solo lectura: no tienes permisos para generar pólizas.');
      }
      if (isPeriodLocked) {
        throw new Error('El periodo contable actual está cerrado con candado fiscal.');
      }
      return apiClient.autoPolizaFromCfdi(cfdiId);
    },
    onSuccess: (poliza) => {
      invalidateAccountingQueries(queryClient, ['cfdis', 'polizas', 'accounts', 'account-ledger', 'reports', 'dashboard']);
      toast.success(
        `Póliza ${poliza.tipo} #${poliza.folio} generada y cuadrada por ${formatCurrency(
          poliza.totalCargos
        )}`
      );
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo generar la póliza desde el CFDI.'));
    }
  });

  const batchAutoPolizaMutation = useMutation({
    mutationFn: async (cfdiIds: string[]) => {
      if (isReadOnly) {
        throw new Error('Modo solo lectura: no tienes permisos para generar pólizas.');
      }
      if (isPeriodLocked) {
        throw new Error('El periodo contable actual está cerrado con candado fiscal.');
      }
      const res = (await apiClient.batchAutoPolizaFromCfdis(cfdiIds)) as {
        count: number;
        failedCount?: number;
        errors?: Array<{ cfdiId: string; uuid?: string; error: string }>;
      };
      return res;
    },
    onSuccess: (res) => {
      invalidateAccountingQueries(queryClient, ['cfdis', 'polizas', 'accounts', 'account-ledger', 'reports', 'dashboard']);
      const errors = res.errors ?? [];
      const failedCount = res.failedCount ?? errors.length;
      const firstErr = errors[0]?.error ? formatCfdiBatchError(errors[0].error) : '';
      if (res.count === 0 && failedCount > 0) {
        toast.error(
          `Error en contabilización en lote: fallaron los ${failedCount} comprobantes.${firstErr ? ` ${firstErr}` : ''}`
        );
      } else if (res.count === 0) {
        toast.info('No se generaron pólizas nuevas para los CFDIs seleccionados.');
      } else if (failedCount > 0) {
        toast.warning(
          `Contabilización parcial: ${res.count} póliza(s) generada(s) y ${failedCount} bloqueado(s)/fallido(s).${firstErr ? ` ${firstErr}` : ''}`
        );
      } else {
        toast.success(
          `¡Contabilización en lote completada! Se generaron ${res.count} pólizas cuadradas automáticamente`
        );
      }
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudieron contabilizar los CFDIs en lote.'));
    }
  });

  const derived = useMemo(() => {
    if (!data) return null;
    const { company, kpis: rawKpis, monthlyTrend, recentPolizas, pendingCfdis } = data;
    const alignedIvaNeto = fiscalWorkpaper
      ? (fiscalWorkpaper.ivaDefinitivo.ivaNetoAPagar > 0
          ? fiscalWorkpaper.ivaDefinitivo.ivaNetoAPagar
          : -fiscalWorkpaper.ivaDefinitivo.saldoFavorIvaRemanente)
      : rawKpis.ivaPorPagarNeto;

    const pasivoCodes = new Set(accounts.filter((a) => a.type === 'PASIVO').map((a) => a.code));
    const totalPasivoFromAccounts = fromCents(
      accounts
        .filter((a) => a.type === 'PASIVO' && (!a.parentCode || !pasivoCodes.has(a.parentCode)))
        .reduce((s, a) => s + (a.nature === 'ACREEDORA' ? 1 : -1) * toCents(a.finalBalance), 0)
    );
    const totalPasivo =
      rawKpis.totalPasivo !== undefined && rawKpis.totalPasivo !== 0
        ? rawKpis.totalPasivo
        : totalPasivoFromAccounts;
    const kpis = { ...rawKpis, ivaPorPagarNeto: alignedIvaNeto, totalPasivo };

    const mesActualNombre =
      MESES_SAT.find((m) => m.periodo === company.currentPeriod)?.nombre || `P${company.currentPeriod}`;
    const maxBar = Math.max(
      1,
      ...monthlyTrend.map((m) => Math.max(m.ingresos, m.egresos))
    );
    const proporcionGastoIngreso =
      kpis.ingresosPeriodo > 0 ? ((kpis.egresosPeriodo / kpis.ingresosPeriodo) * 100).toFixed(1) : '0.0';
    const margenOperativo =
      kpis.ingresosPeriodo > 0 ? ((kpis.utilidadNeta / kpis.ingresosPeriodo) * 100).toFixed(1) : '0.0';
    const razonCoberturaBancos = computeDashboardCashCoverage(kpis.efectivoBancos, totalPasivo);
    const hasActivity = kpis.totalPolizasPeriodo > 0 || kpis.cfdisTotalesPeriodo > 0;
    const hasBankData = Boolean(
      bankRec && (bankRec.statementLines.length > 0 || bankRec.bookMovements.length > 0)
    );
    const isBankReconciled = hasBankData
      ? bankRec!.summary.movimientosPendientesBanco === 0 && bankRec!.summary.movimientosPendientesLibros === 0
      : false;
    const isTrialBalanced = trialBalanceSummary.isBalanced;

    const closingChecks = [
      {
        id: 'add',
        stepNum: '1',
        label: '1. Bóveda ADD & e.firma',
        detail:
          kpis.cfdisTotalesPeriodo === 0
            ? 'Sin CFDIs XML en el periodo'
            : kpis.cfdisPendientesContabilizar === 0
            ? 'Todos los CFDIs al día'
            : `${kpis.cfdisPendientesContabilizar} CFDI(s) sin póliza`,
        done: kpis.cfdisTotalesPeriodo > 0 && kpis.cfdisPendientesContabilizar === 0,
        to: '/add'
      },
      {
        id: 'polizas',
        stepNum: '2',
        label: '2. Pólizas y Partida Doble',
        detail:
          kpis.totalPolizasPeriodo === 0
            ? `0 pólizas en ${mesActualNombre}`
            : isTrialBalanced
            ? `${kpis.totalPolizasPeriodo} pólizas cuadradas en ${mesActualNombre}`
            : `${kpis.totalPolizasPeriodo} pólizas • Descuadre de ${formatCurrency(trialBalanceSummary.difference)}`,
        done: kpis.totalPolizasPeriodo > 0 && isTrialBalanced,
        to: '/polizas'
      },
      {
        id: 'bancos',
        stepNum: '3',
        label: '3. Conciliación Bancaria',
        detail: isBankReconciled
          ? 'Estado de cuenta conciliado 100%'
          : hasBankData
          ? 'Revisión de partidas bancarias'
          : 'Sin movimientos bancarios',
        done: isBankReconciled,
        to: '/fiscal-bancos'
      },
      {
        id: 'fiscal',
        stepNum: '4',
        label: '4. Cédula Fiscal Día 17',
        detail: hasActivity ? `IVA Neto: ${formatCurrency(kpis.ivaPorPagarNeto)}` : 'Pendiente de pólizas o CFDIs',
        done: hasActivity && isTrialBalanced,
        to: '/fiscal-bancos?tab=DIA17'
      },
      {
        id: 'sat',
        stepNum: '5',
        label: '5. Balanza y Cierre SAT',
        detail: !hasActivity
          ? 'Sin movimientos en el periodo'
          : isTrialBalanced
          ? 'Anexo 24 listo para validación'
          : `Descuadre de ${formatCurrency(trialBalanceSummary.difference)}`,
        done: hasActivity && isTrialBalanced && kpis.cfdisPendientesContabilizar === 0,
        to: '/reportes'
      }
    ];

    const efosSummary = computeEfosDashboardSummary(thirdParties, pendingCfdis);

    return {
      company,
      kpis,
      monthlyTrend,
      recentPolizas,
      pendingCfdis,
      mesActualNombre,
      maxBar,
      proporcionGastoIngreso,
      margenOperativo,
      razonCoberturaBancos,
      isBankReconciled,
      isTrialBalanced,
      closingChecks,
      completedChecks: closingChecks.filter((c) => c.done).length,
      efosSummary
    };
  }, [data, bankRec, trialBalanceSummary, thirdParties, fiscalWorkpaper, accounts]);

  return {
    activeCompanyId,
    updatePeriod,
    toast,
    openDeliverables,
    handleOpenLedgerByCode,
    accountsCount: accounts.length,
    bankRec,
    isBankRecLoading,
    isBankRecError,
    isLoading,
    isError,
    isFetching,
    error,
    refetch,
    isPeriodLocked,
    isReadOnly,
    trialBalanceSummary,
    autoPolizaMutation: withLockedMutate(autoPolizaMutation, autoPolizaLock),
    batchAutoPolizaMutation: withLockedMutate(batchAutoPolizaMutation, batchPolizaLock),
    derived
  };
}
