import { bankEligible } from '../../shared/bank-registry';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { getLastDateForPeriod, getTodayLocalIso, parseCalendarDate } from '../../shared/date-utils';
import type { BankStatementLine, CxcCxpAgingBucket, CxcCxpAgingResponse } from '../../shared/types';
import { alignTrialBalanceToAsOfDate } from './cxcCxpTabHelpers';
import { type AgingMode } from './CxcCxpHeaderBuckets';
import { CarteraContenido } from './CarteraContenido';

export interface CxcCxpTabProps {
  activeCompanyId: string;
  currentYear?: number;
  currentPeriod?: number;
  isReadOnlyClient?: boolean;
}

export function usePanelCartera({ activeCompanyId, currentYear, currentPeriod, isReadOnlyClient: isReadOnlyClientProp = false }: CxcCxpTabProps) {
  const navigate = useNavigate();
  const toast = useToast();
  const { activeCompany, isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isPartnerReadOnly = Boolean(isReadOnlyClientProp) || isReadOnlyClient;
  const isReadOnly = isPartnerReadOnly || isReadOnlySupportMode;
  const [mode, setMode] = useState<AgingMode>('CXC');
  const [viewMode, setViewMode] = useState<'DOCUMENTS' | 'STATEMENT'>('DOCUMENTS');
  const [bucketFilter, setBucketFilter] = useState<CxcCxpAgingBucket | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [usePeriodEndCutoff, setUsePeriodEndCutoff] = useState(false);
  const [isExportingXlsx, setIsExportingXlsx] = useState(false);

  const todayIso = useMemo(() => getTodayLocalIso(), []);
  const periodEndIso = useMemo(
    () => (currentYear && currentPeriod ? getLastDateForPeriod(currentYear, currentPeriod) : undefined),
    [currentYear, currentPeriod]
  );
  const hasCutoffToggle = Boolean(periodEndIso && todayIso < periodEndIso);
  const asOfIso = useMemo(() => {
    if (!periodEndIso) return todayIso;
    if (!hasCutoffToggle) return periodEndIso;
    return usePeriodEndCutoff ? periodEndIso : todayIso;
  }, [periodEndIso, todayIso, hasCutoffToggle, usePeriodEndCutoff]);

  useEffect(() => {
    setBucketFilter(null);
    setSearchQuery('');
    setExpandedIds(new Set());
  }, [activeCompanyId, asOfIso]);

  useEffect(() => {
    setUsePeriodEndCutoff(false);
  }, [activeCompanyId, currentYear, currentPeriod]);

  const { data, isLoading, isError, error, refetch } = useQuery<CxcCxpAgingResponse>({
    queryKey: ['cxc-cxp', activeCompanyId, asOfIso ?? 'today'],
    queryFn: () => apiClient.getCxcCxpAging(activeCompanyId, asOfIso),
    enabled: Boolean(activeCompanyId)
  });

  const asOfParts = useMemo(() => parseCalendarDate(asOfIso), [asOfIso]);
  const isPeriod13Cutoff = Boolean(currentYear && currentPeriod === 13 && asOfIso === periodEndIso);
  const reportYear = isPeriod13Cutoff ? currentYear! : asOfParts.year;
  const reportPeriod = isPeriod13Cutoff ? 13 : asOfParts.month;
  const reportPeriodEndIso = useMemo(() => getLastDateForPeriod(reportYear, reportPeriod), [reportYear, reportPeriod]);
  const needsAsOfPolizaAlignment = Boolean(activeCompanyId && asOfIso < reportPeriodEndIso);

  const {
    data: reportsData,
    isError: failedReports,
    isLoading: loadingReports
  } = useQuery({
    queryKey: ['reports', activeCompanyId, reportYear, reportPeriod],
    queryFn: () => apiClient.getReports(activeCompanyId, reportYear, reportPeriod),
    enabled: Boolean(activeCompanyId)
  });

  const { data: asOfPolizas = [], isLoading: loadingAsOfPolizas } = useQuery({
    queryKey: ['polizas', activeCompanyId, reportYear, reportPeriod],
    queryFn: () => apiClient.getPolizas(activeCompanyId, reportYear, reportPeriod),
    enabled: needsAsOfPolizaAlignment
  });

  const rawTrialBalance = reportsData?.trialBalance ?? [];
  const trialBalance = useMemo(
    () => (needsAsOfPolizaAlignment ? alignTrialBalanceToAsOfDate(rawTrialBalance, asOfPolizas, asOfIso) : rawTrialBalance),
    [needsAsOfPolizaAlignment, rawTrialBalance, asOfPolizas, asOfIso]
  );
  const bankAccounts = rawTrialBalance.filter(a => a.companyId === activeCompanyId && bankEligible(a));
  const bankQuery = useQuery<BankStatementLine[]>({
    queryKey: ['cxc-cxp-bank-lines', activeCompanyId, currentYear, currentPeriod, asOfIso,
      bankAccounts.map(a => [a.id, a.currency, a.bankEligibility, a.bankValidFrom, a.bankValidTo])],
    queryFn: async () => {
      const results = await Promise.all(bankAccounts.map(async a => {
        const r = await apiClient.getBankReconciliation(activeCompanyId, a.id, currentYear, currentPeriod);
        if (r.account.id !== a.id || r.account.companyId !== activeCompanyId || r.account.currency !== a.currency ||
            r.statementLines.some(l => l.accountId !== a.id || l.companyId !== activeCompanyId ||
              (l.currency && l.currency !== a.currency))) throw Error('Cuenta bancaria inconsistente.');
        return r.statementLines.filter(l => l.fecha.slice(0, 10) <= asOfIso && bankEligible(a, l.fecha.slice(0, 10)))
          .map(l => ({ ...l, currency: a.currency }));
      }));
      return results.flat();
    },
    enabled: Boolean(activeCompanyId) && !isPartnerReadOnly && bankAccounts.length > 0
  });
  const bankLines = failedReports || bankQuery.isError ? [] : bankQuery.data ?? [];

  const toggleExpanded = (cfdiId: string) => {
    setExpandedIds((prev) => { const next = new Set(prev); if (next.has(cfdiId)) next.delete(cfdiId); else next.add(cfdiId); return next; });
  };

  const items = useMemo(() => (data ? (mode === 'CXC' ? data.cxcItems : data.cxpItems) : []), [data, mode]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((row) => {
      if (bucketFilter && row.bucket !== bucketFilter) return false;
      if (!q) return true;
      return row.rfc.toLowerCase().includes(q) || row.nombre.toLowerCase().includes(q) || (row.serieFolio ?? '').toLowerCase().includes(q) || row.uuid.toLowerCase().includes(q);
    });
  }, [items, bucketFilter, searchQuery]);

  const bucketCounts = useMemo(() => {
    const counts: Record<CxcCxpAgingBucket, number> = { '0_30': 0, '31_60': 0, '61_90': 0, '90_PLUS': 0 };
    for (const row of items) counts[row.bucket] = (counts[row.bucket] ?? 0) + 1;
    return counts;
  }, [items]);

  return {
    navigate, toast, activeCompany, isReadOnly, mode, setMode, viewMode, setViewMode,
    bucketFilter, setBucketFilter, searchQuery, setSearchQuery, expandedIds,
    usePeriodEndCutoff, setUsePeriodEndCutoff, isExportingXlsx, setIsExportingXlsx, todayIso,
    periodEndIso, hasCutoffToggle, data, isLoading, isError, error, refetch,
    needsAsOfPolizaAlignment, loadingReports, loadingAsOfPolizas, trialBalance, bankLines, bankError: bankQuery.isError || failedReports,
    toggleExpanded, items, filteredItems, bucketCounts
  };
}

export function CxcCxpTab(props: CxcCxpTabProps) {
  const estado = usePanelCartera(props);
  return <CarteraContenido {...estado} />;
}
