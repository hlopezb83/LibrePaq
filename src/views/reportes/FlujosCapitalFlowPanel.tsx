import { AlertTriangle, CheckCircle2, TrendingUp } from 'lucide-react';
import { KpiCard, SectionCard, StatusBadge, TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { CashFlowLineItem, CashFlowStatementData } from '../../shared/types/extended-statements.types';

function CashFlowSection({ title, items, totalLabel, totalAmount, emptyLabel }: {
  title: string; items: readonly CashFlowLineItem[]; totalLabel: string; totalAmount: number; emptyLabel: string;
}) {
  return (
    <section className="space-y-1.5">
      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 px-1">{title}</h4>
      <TableShell
        caption={title}
        className="max-w-full rounded-xl border border-slate-200"
        tableClassName="text-xs"
      >
        <thead className="bg-slate-100 text-slate-800 border-b border-slate-200">
          <tr>
            <th scope="col" className="text-left px-3 py-2 font-bold">Concepto</th>
            <th scope="col" className="text-right px-3 py-2 font-bold whitespace-nowrap">Importe MXN</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.length === 0 ? (
            <tr><td colSpan={2} className="text-xs text-slate-600 italic px-3 py-2">{emptyLabel}</td></tr>
          ) : (
            items.map((item) => (
              <tr key={`${item.code}-${item.label}`} className="hover:bg-slate-50">
                <th scope="row" className="text-left font-normal text-slate-700 px-3 py-1.5">
                  <span className="font-mono tabular-nums text-[11px] text-slate-700 font-semibold mr-2">{item.satReference ?? item.code}</span>
                  {item.label}
                </th>
                <td className={`text-right font-mono font-semibold tabular-nums whitespace-nowrap px-3 py-1.5 ${item.amount < 0 ? 'text-red-700' : 'text-slate-900'}`}>
                  {formatCurrency(item.amount)}
                </td>
              </tr>
            ))
          )}
        </tbody>
        <tfoot className="bg-slate-50/90 border-t border-slate-300 font-bold text-slate-900">
          <tr>
            <th scope="row" className="text-left px-3 py-2 font-bold text-slate-900">{totalLabel}</th>
            <td className={`text-right px-3 py-2 font-mono tabular-nums whitespace-nowrap ${totalAmount < 0 ? 'text-red-700' : 'text-emerald-800'}`}>
              {formatCurrency(totalAmount)}
            </td>
          </tr>
        </tfoot>
      </TableShell>
    </section>
  );
}

export function FlujosCapitalFlowPanel({
  cashFlow,
  cashFlowWindowLabel
}: {
  cashFlow: CashFlowStatementData;
  cashFlowWindowLabel?: string;
}) {
  return (
    <SectionCard as="div" className="p-4! sm:p-6! max-w-4xl mx-auto" bodyClassName="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-5 h-5 text-blue-700" aria-hidden="true" />
            <h3 className="text-sm font-bold text-slate-900 uppercase">Estado de Flujos de Efectivo — Método Indirecto (NIF B-2)</h3>
          </div>
          {cashFlowWindowLabel && (
            <p className="text-[11px] text-slate-600 pl-7">
              Ventana: <span className="font-mono tabular-nums">{cashFlowWindowLabel}</span>
            </p>
          )}
        </div>
        <span role={cashFlow.isReconciled ? 'status' : 'alert'} aria-live={cashFlow.isReconciled ? 'polite' : 'assertive'}>
          <StatusBadge
            tone={cashFlow.isReconciled ? 'emerald' : 'amber'}
            icon={cashFlow.isReconciled ? <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> : <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            {cashFlow.isReconciled ? 'Reconciliado con Caja y Bancos' : (
              <span>
                Diferencia: <span className="font-mono tabular-nums">{formatCurrency(cashFlow.diferenciaReconciliacion)}</span>
              </span>
            )}
          </StatusBadge>
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <KpiCard label="Flujo Operación" value={formatCurrency(cashFlow.flujoNetoOperacion)} valueClassName={cashFlow.flujoNetoOperacion < 0 ? 'text-red-700' : 'text-emerald-800'} />
        <KpiCard label="Flujo Inversión" value={formatCurrency(cashFlow.flujoNetoInversion)} valueClassName={cashFlow.flujoNetoInversion < 0 ? 'text-red-700' : 'text-slate-900'} />
        <KpiCard label="Flujo Financiamiento" value={formatCurrency(cashFlow.flujoNetoFinanciamiento)} valueClassName={cashFlow.flujoNetoFinanciamiento < 0 ? 'text-red-700' : 'text-slate-900'} />
      </div>

      <CashFlowSection title="1. Actividades de Operación" items={cashFlow.actividadesOperacion} totalLabel="(=) Flujo Neto de Actividades de Operación" totalAmount={cashFlow.flujoNetoOperacion} emptyLabel="Sin movimientos operativos en el periodo." />
      <CashFlowSection title="2. Actividades de Inversión" items={cashFlow.actividadesInversion} totalLabel="(=) Flujo Neto de Actividades de Inversión" totalAmount={cashFlow.flujoNetoInversion} emptyLabel="Sin adquisiciones o bajas de activos fijos en el periodo." />
      <CashFlowSection title="3. Actividades de Financiamiento" items={cashFlow.actividadesFinanciamiento} totalLabel="(=) Flujo Neto de Actividades de Financiamiento" totalAmount={cashFlow.flujoNetoFinanciamiento} emptyLabel="Sin movimientos de deuda a largo plazo o capital social en el periodo." />

      <div className="p-4 rounded-xl bg-[#0A1120] text-white grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
        <div>
          <div className="text-[11px] text-slate-300">Variación Neta de Efectivo</div>
          <div className={`text-base font-bold font-mono tabular-nums ${cashFlow.variacionNetaEfectivo < 0 ? 'text-red-400' : 'text-emerald-400'}`}>
            {formatCurrency(cashFlow.variacionNetaEfectivo)}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate-300">(+) Efectivo Inicial (101/102/103)</div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-100">{formatCurrency(cashFlow.efectivoInicial)}</div>
        </div>
        <div className="sm:text-right">
          <div className="text-[11px] text-slate-300">(=) Efectivo Final en Bancos</div>
          <div className="text-lg font-extrabold font-mono tabular-nums text-blue-300">{formatCurrency(cashFlow.efectivoFinal)}</div>
        </div>
      </div>
    </SectionCard>
  );
}
