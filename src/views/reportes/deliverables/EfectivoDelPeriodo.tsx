import type { ReactNode } from 'react';
import { formatCurrency } from '../../../lib/formatters';
import type { ExtendedFinancialStatementsResponse } from '../../../shared/types/extended-statements.types';
import { c126, c177, c92 } from '../../../components/ui/cls';

interface ActivityProps {
  name: string;
  items: ExtendedFinancialStatementsResponse['cashFlow']['actividadesOperacion'];
  total: number;
  empty?: string;
  children?: ReactNode;
}

function Activity({ name, items, total, empty, children }: ActivityProps) {
  return (
    <div className="space-y-1">
      <div className={c177}>Actividades de {name}</div>
      {children}
      {empty && !items.length && <div className="font-sans text-slate-600 italic">{empty}</div>}
      {items.map(item => (
        <div key={`${item.code}-${item.label}`} className={c126}>
          <span className="font-sans text-slate-700">
            <span className="font-mono text-[11px] text-slate-600 mr-1.5">{item.satReference ?? item.code}</span>
            {item.label}
          </span>
          <span className={item.amount < 0 ? 'text-red-700' : ''}>{formatCurrency(item.amount)}</span>
        </div>
      ))}
      <div className={c92}>
        <span className="font-sans text-slate-900">Flujo Neto de Actividades de {name}</span>
        <span>{formatCurrency(total)}</span>
      </div>
    </div>
  );
}

type Props = Pick<ExtendedFinancialStatementsResponse, 'cashFlow' | 'cashFlowWindowLabel'>;

export function EfectivoDelPeriodo({ cashFlow, cashFlowWindowLabel }: Props) {
  const uaiItem = cashFlow.actividadesOperacion.find((i) => i.code === 'UAI') ?? cashFlow.actividadesOperacion[0];
  const uaiAmount = uaiItem?.amount ?? cashFlow.utilidadNeta;
  const provisionIsr = Number((uaiAmount - cashFlow.utilidadNeta).toFixed(2));

  return (
    <section className="border border-slate-200 rounded-lg overflow-hidden text-xs">
      <div className="bg-slate-100 px-3 py-1.5 font-bold uppercase text-[11px] text-slate-900 flex flex-wrap justify-between gap-2">
        <span>1. Estado de Flujos de Efectivo — Método Indirecto (NIF B-2)</span>
        <span className="font-normal text-slate-600">{cashFlowWindowLabel}</span>
      </div>
      <div className="p-3 space-y-3 font-mono tabular-nums">
        <Activity name="Operación" items={cashFlow.actividadesOperacion} total={cashFlow.flujoNetoOperacion}>
          {Math.abs(provisionIsr) >= 0.01 && (
            <div className="flex justify-between text-[11px] text-slate-600 bg-slate-50 px-2 py-0.5 rounded">
              <span className="font-sans">
                Utilidad Neta ({formatCurrency(cashFlow.utilidadNeta)}) + Provisión ISR del Periodo
              </span>
              <span>+{formatCurrency(provisionIsr)}</span>
            </div>
          )}
        </Activity>
        <Activity
          name="Inversión"
          items={cashFlow.actividadesInversion}
          total={cashFlow.flujoNetoInversion}
          empty="Sin movimientos de inversión en el periodo."
        />
        <Activity
          name="Financiamiento"
          items={cashFlow.actividadesFinanciamiento}
          total={cashFlow.flujoNetoFinanciamiento}
          empty="Sin movimientos de financiamiento en el periodo."
        />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t-2 border-slate-800 font-bold text-slate-900">
          <div>Variación: {formatCurrency(cashFlow.variacionNetaEfectivo)}</div>
          <div className="sm:text-center">Inicial (101-103): {formatCurrency(cashFlow.efectivoInicial)}</div>
          <div className="sm:text-right text-blue-900">Final: {formatCurrency(cashFlow.efectivoFinal)}</div>
        </div>
      </div>
    </section>
  );
}
