import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Download, FileCheck2, FileSpreadsheet, Printer, RefreshCw, Users } from 'lucide-react';
import { Button, ClearFiltersButton, EmptyState, LoadingState, SearchInput, SectionCard } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { downloadCsvFile } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { getLastDateForPeriod, getTodayLocalIso, parseCalendarDate } from '../../shared/date-utils';
import { findPossibleBankPaymentsForCxcCxp, groupCxcCxpByCounterparty } from '../../shared/engine/cxc-cxp-helpers';
import type { BankStatementLine, CxcCxpAgingBucket, CxcCxpAgingResponse } from '../../shared/types';
import { alignTrialBalanceToAsOfDate, CXC_CXP_BUCKET_LABELS, CXC_CXP_BUCKET_META } from './cxcCxpTabHelpers';
import { computeCxcCxpAmarreSummary, CxcCxpAmarreCard } from './CxcCxpAmarreCard';
import { exportCxcCxpStatementXlsx, printCxcCxpStatementPdf } from './CxcCxpExport';
import { CxcCxpHeaderBuckets, type AgingMode } from './CxcCxpHeaderBuckets';
import { CxcCxpStatementView } from './CxcCxpStatementView';
import { CxcCxpTable } from './CxcCxpTable';

export interface CxcCxpTabProps {
  activeCompanyId: string;
  currentYear?: number;
  currentPeriod?: number;
  isReadOnlyClient?: boolean;
}

type CxcCxpApiClient = typeof apiClient & {
  getCxcCxpAging?: (companyId: string, asOfIso?: string) => Promise<CxcCxpAgingResponse>;
};

export function CxcCxpTab({ activeCompanyId, currentYear, currentPeriod, isReadOnlyClient: isReadOnlyClientProp = false }: CxcCxpTabProps) {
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
    queryFn: () => {
      const client = apiClient as CxcCxpApiClient;
      if (typeof client.getCxcCxpAging !== 'function') {
        throw new Error('El servicio de antigüedad de saldos CxC / CxP no está disponible temporalmente.');
      }
      return client.getCxcCxpAging(activeCompanyId, asOfIso);
    },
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
  const bankAccountIds = useMemo(() => rawTrialBalance.filter((a) => a.isAffectable && a.code.startsWith('102')).map((a) => a.id), [rawTrialBalance]);

  const { data: bankLines = [] } = useQuery<BankStatementLine[]>({
    queryKey: ['cxc-cxp-bank-lines', activeCompanyId, currentYear, currentPeriod, bankAccountIds.join(',')],
    queryFn: async () => {
      const targetIds = bankAccountIds.length > 0 ? bankAccountIds : [`${activeCompanyId}_102-01-001`];
      const results = await Promise.all(targetIds.map((accId) => apiClient.getBankReconciliation(activeCompanyId, accId, currentYear, currentPeriod).catch(() => null)));
      return results.flatMap((r) => r?.statementLines ?? []);
    },
    enabled: Boolean(activeCompanyId) && !isPartnerReadOnly
  });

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

  if (isError) {
    return (
      <div role="alert" className="max-w-lg mx-auto my-8">
        <EmptyState
          variant="card" tone="red"
          icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
          title="Error al consultar antigüedad de saldos PPD"
          description={toFriendlyErrorMessage(error, 'Error de conexión con el servidor contable.')}
          actions={<Button variant="primary" onClick={() => void refetch()} leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}>Reintentar consulta</Button>}
        />
      </div>
    );
  }

  if (isLoading || !data) {
    return <LoadingState title="Calculando antigüedad de saldos CxC / CxP y complementos Pago 2.0..." />;
  }

  const modeTabs: ReadonlyArray<{ id: AgingMode; label: string }> = [
    { id: 'CXC', label: `CxC PPD (${data.cxcItems.length})` },
    { id: 'CXP', label: `CxP PPD (${data.cxpItems.length})` }
  ];

  const handleModeChange = (nextMode: AgingMode) => {
    setMode(nextMode);
    setBucketFilter(null);
  };

  const handleExportCsv = () => {
    const headers = ['Cartera', 'RFC', 'RazonSocial', 'SerieFolio', 'UUID', 'Fecha', 'Moneda', 'TotalMXN', 'PagadoMXN', 'SaldoInsolutoMXN', 'DiasAntiguedad', 'Rango'];
    const rows = filteredItems.map((r) => [
      mode, r.rfc, r.nombre, r.serieFolio, r.uuid, r.fecha, r.moneda,
      r.totalOriginalMxn.toFixed(2), r.totalPagadoMxn.toFixed(2), r.saldoInsolutoMxn.toFixed(2),
      r.daysPast, CXC_CXP_BUCKET_LABELS[r.bucket] ?? r.bucket
    ]);
    downloadCsvFile(`Antiguedad_${mode}_${data.asOfDate}.csv`, headers, rows);
    toast.success(`Cartera ${mode} exportada en CSV (${filteredItems.length} registros).`);
  };

  const buckets = mode === 'CXC' ? data.cxcBuckets : data.cxpBuckets;
  const totalInsoluto = mode === 'CXC' ? data.cxcTotal : data.cxpTotal;
  const otherMode: AgingMode = mode === 'CXC' ? 'CXP' : 'CXC';
  const otherCount = mode === 'CXC' ? data.cxpItems.length : data.cxcItems.length;
  const hasFilters = bucketFilter !== null || searchQuery.trim() !== '';
  const partyGroups = groupCxcCxpByCounterparty(filteredItems);
  const bankMatchesByCfdiId = findPossibleBankPaymentsForCxcCxp(filteredItems, bankLines, mode);
  const amarre = computeCxcCxpAmarreSummary(mode, totalInsoluto, trialBalance);
  const compName = activeCompany?.name ?? 'Empresa';
  const compRfc = activeCompany?.rfc ?? 'XAXX010101000';

  const handleExportXlsx = async (targetGroups = partyGroups, targetItems = filteredItems, isIndividualExport = false) => {
    if (isExportingXlsx) return;
    setIsExportingXlsx(true);
    try {
      await exportCxcCxpStatementXlsx({ companyName: compName, companyRfc: compRfc, mode, asOfDate: data.asOfDate, groups: targetGroups, items: targetItems, amarre: isIndividualExport ? null : amarre, isIndividualExport });
      toast.success(`Estado de Cuenta ${mode} exportado en Excel (.xlsx).`);
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, `Error al exportar Estado de Cuenta ${mode} a Excel (.xlsx).`));
    } finally {
      setIsExportingXlsx(false);
    }
  };

  const handlePrintPdf = (targetGroups = partyGroups, isIndividualExport = false) => {
    const ok = printCxcCxpStatementPdf({ companyName: compName, companyRfc: compRfc, mode, asOfDate: data.asOfDate, groups: targetGroups, amarre: isIndividualExport ? null : amarre, isIndividualExport });
    if (!ok) toast.error('Permite las ventanas emergentes para imprimir o guardar el PDF.');
  };

  return (
    <div className="space-y-4">
      <CxcCxpHeaderBuckets
        mode={mode}
        onModeChange={handleModeChange}
        modeTabs={modeTabs}
        asOfDate={data.asOfDate}
        hasCutoffToggle={hasCutoffToggle}
        usePeriodEndCutoff={usePeriodEndCutoff}
        onToggleCutoff={() => setUsePeriodEndCutoff((prev) => !prev)}
        todayIso={todayIso}
        periodEndIso={periodEndIso}
        bucketMeta={CXC_CXP_BUCKET_META}
        bucketFilter={bucketFilter}
        onToggleBucket={(key) => setBucketFilter((prev) => (prev === key ? null : key))}
        bucketCounts={bucketCounts}
        buckets={buckets}
        totalInsoluto={totalInsoluto}
        itemsCount={items.length}
      />

      <CxcCxpAmarreCard mode={mode} carteraTotal={totalInsoluto} trialBalance={trialBalance} isLoading={loadingReports || (needsAsOfPolizaAlignment && loadingAsOfPolizas)} />

      <div id="cxc-cxp-panel" role="tabpanel" aria-labelledby={`cxc-cxp-mode-${mode}`}>
        <SectionCard as="div" className="p-0! overflow-x-clip" bodyClassName="mt-0!">
        {items.length > 0 && (
          <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
            <div className="flex-1 min-w-[220px] max-w-md">
              <label htmlFor="cxc-cxp-search" className="visually-hidden">
                Buscar por RFC, nombre, serie-folio o UUID
              </label>
              <SearchInput
                id="cxc-cxp-search"
                size="sm"
                value={searchQuery}
                onChange={setSearchQuery}
                clearLabel="Limpiar búsqueda de cartera"
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && searchQuery) {
                    e.preventDefault();
                    setSearchQuery('');
                  }
                }}
                placeholder="Buscar por RFC, razón social, serie-folio o UUID..."
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={viewMode === 'STATEMENT' ? 'primary' : 'secondary'}
                aria-pressed={viewMode === 'STATEMENT'}
                onClick={() => setViewMode((v) => (v === 'DOCUMENTS' ? 'STATEMENT' : 'DOCUMENTS'))}
                leftIcon={<Users className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                {viewMode === 'STATEMENT'
                  ? 'Ver por Documento'
                  : `Estado de Cuenta por ${mode === 'CXC' ? 'Cliente' : 'Proveedor'} (${partyGroups.length})`}
              </Button>
              {hasFilters && (
                <ClearFiltersButton
                  onClick={() => { setBucketFilter(null); setSearchQuery(''); }}
                  label={`Limpiar filtros (${filteredItems.length}/${items.length})`}
                />
              )}
              <Button size="sm" variant="export-outline" loading={isExportingXlsx} onClick={() => void handleExportXlsx()} disabled={filteredItems.length === 0 || isExportingXlsx} leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />}>
                {isExportingXlsx ? 'Exportando...' : 'Excel (.XLSX)'}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => handlePrintPdf()} disabled={filteredItems.length === 0} leftIcon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}>
                PDF
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={handleExportCsv}
                disabled={filteredItems.length === 0}
                title={filteredItems.length === 0 ? 'Sin registros filtrados para exportar' : 'Exportar cartera filtrada a CSV'}
                leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                CSV
              </Button>
            </div>
          </div>
        )}

        {filteredItems.length === 0 ? (
          <EmptyState
            icon={<FileCheck2 className="w-6 h-6" aria-hidden="true" />}
            tone="emerald"
            title={
              hasFilters
                ? 'Sin comprobantes PPD que coincidan con el filtro'
                : mode === 'CXC'
                  ? 'Sin facturas emitidas PPD con saldo pendiente'
                  : 'Sin facturas recibidas PPD con saldo pendiente'
            }
            description={
              hasFilters
                ? 'Ajusta los criterios de búsqueda o el rango de antigüedad seleccionado.'
                : 'No hay comprobantes con método de pago PPD en esta cartera o todos han sido liquidados con Complementos de Pago 2.0.'
            }
            actions={
              <>
                {hasFilters && (
                  <ClearFiltersButton onClick={() => { setBucketFilter(null); setSearchQuery(''); }} />
                )}
                {!hasFilters && otherCount > 0 && (
                  <Button size="sm" variant="primary" onClick={() => setMode(otherMode)}>
                    Ver {otherMode === 'CXP' ? 'Cuentas por Pagar (CxP)' : 'Cuentas por Cobrar (CxC)'} ({otherCount})
                  </Button>
                )}
                {!hasFilters && !isReadOnly && (
                  <Button size="sm" variant="secondary" onClick={() => void navigate({ to: '/add' })}>
                    Ir a Bóveda CFDI (ADD)
                  </Button>
                )}
              </>
            }
          />
        ) : viewMode === 'STATEMENT' ? (
          <CxcCxpStatementView
            mode={mode}
            groups={partyGroups}
            bankMatchesByCfdiId={bankMatchesByCfdiId}
            isExportingXlsx={isExportingXlsx}
            onExportPartyXlsx={(g) => handleExportXlsx([g], g.documents, true)}
            onPrintPartyPdf={(g) => handlePrintPdf([g], true)}
          />
        ) : (
          <CxcCxpTable
            mode={mode}
            items={filteredItems}
            bucketMeta={CXC_CXP_BUCKET_META}
            expandedIds={expandedIds}
            onToggleExpanded={toggleExpanded}
            bankMatchesByCfdiId={bankMatchesByCfdiId}
          />
        )}
        </SectionCard>
      </div>
    </div>
  );
}
