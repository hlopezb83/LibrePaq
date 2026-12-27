import { AlertTriangle, CheckCircle2, Download, Layers } from 'lucide-react';
import { Button, SectionCard, StatusBadge, TabBar, TableShell, type TabBarItem } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { FlujosCapitalFlowPanel } from './FlujosCapitalFlowPanel';
import type { useFlujosCapital } from './FlujosCapitalTab';
import { ComparativoInteranual } from './ComparativoInteranual';
import type { SubTabId } from './FlujosCapitalTab';
import { c12, c125, c164, c193, c259, c6, c9 } from '../../components/ui/cls';

const SUB_TABS: ReadonlyArray<TabBarItem<SubTabId>> = [
  { id: 'FLUJOS', label: 'Flujos de Efectivo (NIF B-2)' },
  { id: 'CAPITAL', label: 'Cambios en el Capital (NIF B-4)' },
  { id: 'COMPARATIVO', label: 'Comparativo vs. Ejercicio Anterior' }
];

export function ContenidoFlujosCapital(estado: ReturnType<typeof useFlujosCapital>) {
  const {
    company, activeSubTab, setActiveSubTab, isExporting, data, handleExport, cashFlow,
    equityChanges, prevYearHeader, periodBanner
  } = estado;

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
          <div className={c9}>
            <div className={c6}>
              <Layers className={c193} aria-hidden="true" />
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
            className={c259}
            tableClassName="text-xs"
          >
            <thead className="sticky top-0 bg-slate-100 text-slate-800 border-b border-slate-200 z-10">
              <tr>
                <th scope="col" className="text-left px-3 py-2.5 font-bold">Concepto / Movimiento</th>
                {equityChanges.columns.map((col) => (
                  <th key={col.key} scope="col" className={c164}>
                    <div>{col.label}</div>
                    <div className="text-[11px] font-mono tabular-nums font-normal text-slate-700">{col.satRef}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={c12}>
              {equityChanges.rows.map((row) => (
                <tr key={row.id} className={row.rowType !== 'MOVEMENT' ? 'bg-slate-50 font-bold text-slate-900' : 'text-slate-700 hover:bg-blue-50/30'}>
                  <th scope="row" className="text-left px-3 py-2.5 font-semibold">{row.concepto}</th>
                  <td className={c125}>{formatCurrency(row.capitalSocial)}</td>
                  <td className={c125}>{formatCurrency(row.reservaLegal)}</td>
                  <td className={c125}>{formatCurrency(row.resultadosAcumulados)}</td>
                  <td className={c125}>{formatCurrency(row.resultadoEjercicio)}</td>
                  <td className="text-right px-3 py-2.5 font-mono font-bold text-blue-900 tabular-nums whitespace-nowrap">{formatCurrency(row.total)}</td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        </SectionCard>
      </div>

      <ComparativoInteranual estado={estado} />
    </div>
  );
}
