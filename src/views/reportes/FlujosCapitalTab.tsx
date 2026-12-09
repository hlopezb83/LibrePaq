import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRightLeft, CheckCircle2, Download, Layers } from 'lucide-react';
import { AlertBanner, Button, Checkbox, EmptyState, SectionCard, StatusBadge, TabBar, TableShell, type TabBarItem } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { formatBalanceCutoffLabel } from '../../shared/date-utils';
import { exportExtendedStatementsXlsx } from '../../lib/excel-export';
import { formatCurrency } from '../../lib/formatters';
import { apiClient } from '../../lib/api-client';
import {
  DEFAULT_DELIVERABLE_CONFIG,
  type DeliverableBrandingConfig
} from '../../lib/deliverable-branding';
import { computeExtendedFinancialStatements } from '../../shared/engine/extended-statements.engine';
import type { AccountWithBalance, ClosingMovementsRecord, Company } from '../../shared/types';
import { FlujosCapitalFlowPanel } from './FlujosCapitalFlowPanel';

type SubTabId = 'FLUJOS' | 'CAPITAL' | 'COMPARATIVO';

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

const SUB_TABS: ReadonlyArray<TabBarItem<SubTabId>> = [
  { id: 'FLUJOS', label: 'Flujos de Efectivo (NIF B-2)' },
  { id: 'CAPITAL', label: 'Cambios en el Capital (NIF B-4)' },
  { id: 'COMPARATIVO', label: 'Comparativo vs. Ejercicio Anterior' }
];

export function FlujosCapitalTab({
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

  return (
    <div className="space-y-5">
      <SectionCard as="div" bodyClassName="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b-2 border-slate-900 pb-4">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 uppercase tracking-tight truncate">{company.name}</h2>
            <div className="text-xs font-mono tabular-nums text-slate-600 mt-0.5 truncate">
              RFC: <span className="font-semibold">{company.rfc}</span> • {periodBanner} • Base: {prevYearHeader}
            </div>
            <div className="text-xs font-bold text-blue-900 mt-1 uppercase tracking-wide">
              4 Estados Financieros Básicos (NIF B-2 y NIF B-4) y Comparativo Interanual
            </div>
          </div>
          <Button
            variant="export"
            size="md"
            onClick={handleExport}
            loading={isExporting}
            leftIcon={<Download className="w-4 h-4" aria-hidden="true" />}
            className="no-print"
          >
            {isExporting ? 'Generando Excel...' : 'Exportar Excel NIF (.xlsx)'}
          </Button>
        </div>

        <TabBar
          tabs={SUB_TABS}
          activeId={activeSubTab}
          onSelect={setActiveSubTab}
          idPrefix="nif-subtab-"
          ariaLabel="Sub-secciones de estados financieros NIF B-2, NIF B-4 y comparativo"
          panelId={`nif-subpanel-${activeSubTab}`}
          className="no-print"
        />
      </SectionCard>

      <div id="nif-subpanel-FLUJOS" role="tabpanel" aria-labelledby="nif-subtab-FLUJOS" hidden={activeSubTab !== 'FLUJOS'}>
        <FlujosCapitalFlowPanel cashFlow={cashFlow} cashFlowWindowLabel={data.cashFlowWindowLabel} />
      </div>

      <div id="nif-subpanel-CAPITAL" role="tabpanel" aria-labelledby="nif-subtab-CAPITAL" hidden={activeSubTab !== 'CAPITAL'}>
        <SectionCard as="div" className="p-4! sm:p-6!" bodyClassName="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="w-5 h-5 text-blue-700" aria-hidden="true" />
              <h3 className="text-sm font-bold text-slate-900 uppercase">Estado de Cambios en el Capital Contable (NIF B-4)</h3>
            </div>
            <span role={equityChanges.isBalanced ? 'status' : 'alert'} aria-live={equityChanges.isBalanced ? 'polite' : 'assertive'}>
              <StatusBadge
                tone={equityChanges.isBalanced ? 'emerald' : 'amber'}
                icon={equityChanges.isBalanced ? <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> : <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                {equityChanges.isBalanced ? 'Cuadre Horizontal/Vertical Verificado' : 'Revisar Cuadre Patrimonial'}
              </StatusBadge>
            </span>
          </div>

          <TableShell
            caption="Estado de Cambios en el Capital Contable NIF B-4"
            stickyHeader
            className="max-w-full rounded-xl border border-slate-200"
            tableClassName="text-xs"
          >
            <thead className="sticky top-0 bg-slate-100 text-slate-800 border-b border-slate-200 z-10">
              <tr>
                <th scope="col" className="text-left px-3 py-2.5 font-bold">Concepto / Movimiento</th>
                {equityChanges.columns.map((col) => (
                  <th key={col.key} scope="col" className="text-right px-3 py-2.5 font-bold whitespace-nowrap">
                    <div>{col.label}</div>
                    <div className="text-[11px] font-mono tabular-nums font-normal text-slate-700">{col.satRef}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {equityChanges.rows.map((row) => (
                <tr key={row.id} className={row.rowType !== 'MOVEMENT' ? 'bg-slate-50 font-bold text-slate-900' : 'text-slate-700 hover:bg-blue-50/30'}>
                  <th scope="row" className="text-left px-3 py-2.5 font-semibold">{row.concepto}</th>
                  <td className="text-right px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">{formatCurrency(row.capitalSocial)}</td>
                  <td className="text-right px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">{formatCurrency(row.reservaLegal)}</td>
                  <td className="text-right px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">{formatCurrency(row.resultadosAcumulados)}</td>
                  <td className="text-right px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">{formatCurrency(row.resultadoEjercicio)}</td>
                  <td className="text-right px-3 py-2.5 font-mono font-bold text-blue-900 tabular-nums whitespace-nowrap">{formatCurrency(row.total)}</td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        </SectionCard>
      </div>

      <div id="nif-subpanel-COMPARATIVO" role="tabpanel" aria-labelledby="nif-subtab-COMPARATIVO" hidden={activeSubTab !== 'COMPARATIVO'}>
        <SectionCard as="div" className="p-4! sm:p-6!" bodyClassName="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ArrowRightLeft className="w-5 h-5 text-blue-700" aria-hidden="true" />
              <h3 className="text-sm font-bold text-slate-900 uppercase">
                Comparativo Interanual: Ejercicio <span className="font-mono tabular-nums">{ejercicio}</span> vs. <span className="font-mono tabular-nums">{prevYearHeader}</span>
              </h3>
            </div>
            <Checkbox
              id="comparative-hide-zero"
              checked={hideZeroRows}
              onChange={setHideZeroRows}
              containerClassName="items-center! no-print"
              label={<span className="font-medium">Ocultar cuentas sin saldo</span>}
            />
          </div>

          {isLoadingPrevReports ? (
            <AlertBanner tone="blue">
              Consultando saldos comparativos del <span className="font-mono tabular-nums">{prevYearHeader}</span>...
            </AlertBanner>
          ) : !data.hasPreviousComparative ? (
            <AlertBanner tone="warning">
              No existen saldos previos registrados para el <span className="font-mono tabular-nums">{prevYearHeader}</span>; la columna comparativa se muestra en <span className="font-mono tabular-nums">$0.00</span>.
            </AlertBanner>
          ) : null}

          {comparativeRows.length === 0 ? (
            <EmptyState
              variant="dashed"
              tone="slate"
              icon={<ArrowRightLeft className="w-5 h-5" aria-hidden="true" />}
              title="Sin saldos en el comparativo"
              description="No hay cuentas con saldo distinto de cero en este comparativo interanual."
              actions={
                hideZeroRows ? (
                  <Button variant="primary" size="sm" className="no-print" onClick={() => setHideZeroRows(false)}>
                    Mostrar cuentas sin saldo
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <TableShell
              caption="Comparativo Interanual de Balanza"
              stickyHeader
              maxHeightClassName="max-h-[540px]"
              className="max-w-full rounded-xl border border-slate-200"
              tableClassName="text-xs"
            >
              <thead className="sticky top-0 bg-slate-100 text-slate-800 border-b border-slate-200 z-10">
                <tr>
                  <th scope="col" className="text-left px-3 py-2.5 font-bold">Código</th>
                  <th scope="col" className="text-left px-3 py-2.5 font-bold">Cuenta Contable</th>
                  <th scope="col" className="text-right px-3 py-2.5 font-bold whitespace-nowrap">Ejercicio <span className="font-mono tabular-nums">{ejercicio}</span></th>
                  <th scope="col" className="text-right px-3 py-2.5 font-bold whitespace-nowrap font-mono tabular-nums">{prevYearHeader}</th>
                  <th scope="col" className="text-right px-3 py-2.5 font-bold whitespace-nowrap">Variación $</th>
                  <th scope="col" className="text-right px-3 py-2.5 font-bold whitespace-nowrap">Variación %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {comparativeRows.map((row) => (
                  <tr key={row.code} className={row.level <= 2 ? 'bg-slate-50/90 font-bold text-slate-900' : 'text-slate-700 hover:bg-blue-50/30'}>
                    <th scope="row" className="text-left px-3 py-2 font-mono tabular-nums text-blue-800 whitespace-nowrap">
                      {onSelectAccount ? (
                        <button type="button" onClick={() => onSelectAccount(row.accountId)} aria-label={`Ver auxiliar de la cuenta ${row.code} ${row.name}`} title={`Ver auxiliar contable de ${row.code}`} className="underline decoration-dotted cursor-pointer">
                          {row.code}
                        </button>
                      ) : row.code}
                    </th>
                    <td className="px-3 py-2">{row.name}</td>
                    <td className="text-right px-3 py-2 font-mono tabular-nums whitespace-nowrap">{formatCurrency(row.currentBalance)}</td>
                    <td className="text-right px-3 py-2 font-mono tabular-nums whitespace-nowrap text-slate-700">{formatCurrency(row.previousBalance)}</td>
                    <td className={`text-right px-3 py-2 font-mono tabular-nums whitespace-nowrap ${row.varianceAmount < 0 ? 'text-red-700' : 'text-emerald-800'}`}>
                      {formatCurrency(row.varianceAmount)}
                    </td>
                    <td className="text-right px-3 py-2 font-mono tabular-nums whitespace-nowrap text-slate-700">
                      {row.variancePct === null ? <span title="Sin saldo en el ejercicio anterior para calcular variación porcentual">N/A</span> : `${row.variancePct > 0 ? '+' : ''}${row.variancePct.toFixed(2)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
