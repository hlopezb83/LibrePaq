import { formatIncomePeriodLabel } from '../../../shared/date-utils';
import type { AccountWithBalance, FinancialStatementsResponse } from '../../../shared/types';
export { getMomVarianceColorClass } from './filasResultados';
import { formatCurrency } from '../../../lib/formatters';
import { TableShell } from '../../../components/ui';
import { DeliverableHeader, DeliverableSignaturesBlock, type DeliverableInfo } from './DeliverableLayout';
import { crearFilasResultados, fmtPct, fmtVarPct } from './filasResultados';
import { c12, c32, c64 } from '../../../components/ui/cls';

interface DeliverableResultadosDocProps extends DeliverableInfo {
  hideZeroAccounts?: boolean;
  incomeStatement: FinancialStatementsResponse['incomeStatement'];
  prevMonthIncomeStatement?: FinancialStatementsResponse['incomeStatement'] | null;
}

export function DeliverableResultadosDoc(props: DeliverableResultadosDocProps) {
  const { company, year, period, mesNombre, hideZeroAccounts = false, incomeStatement, prevMonthIncomeStatement } = props;
  const periodLabel = formatIncomePeriodLabel(year, period, mesNombre);
  const p = incomeStatement.periodTotals;
  const pm = prevMonthIncomeStatement?.periodTotals;
  const mesSales = p?.totalIngresos ?? 0;
  const utilOp = incomeStatement.utilidadOperativa ?? incomeStatement.utilidadBruta - incomeStatement.totalGastos;
  const pUtilOp = p?.utilidadOperativa ?? (p ? p.utilidadBruta - p.totalGastos : 0);
  const pmUtilOp = pm?.utilidadOperativa ?? (pm ? pm.utilidadBruta - pm.totalGastos : 0);
  const rifProductos = incomeStatement.rifProductos ?? [];
  const rifGastos = incomeStatement.rifGastos ?? [];
  const rifNeto = incomeStatement.rifNeto ?? 0;
  const pRifNeto = p?.rifNeto ?? 0;
  const pmRifNeto = pm?.rifNeto ?? 0;
  const uai = incomeStatement.utilidadAntesImpuestos ?? utilOp + rifNeto;
  const pUai = p?.utilidadAntesImpuestos ?? pUtilOp + pRifNeto;
  const pmUai = pm?.utilidadAntesImpuestos ?? pmUtilOp + pmRifNeto;
  const totalIsr = incomeStatement.totalIsr ?? 0;
  const pIsr = p?.totalIsr ?? 0;
  const pmIsr = pm?.totalIsr ?? 0;
  const isLoss = incomeStatement.utilidadNeta < 0;

  const prevAccMap = new Map<string, AccountWithBalance>();
  if (prevMonthIncomeStatement) {
    for (const grp of [
      prevMonthIncomeStatement.ingresos, prevMonthIncomeStatement.costos,
      prevMonthIncomeStatement.gastos, prevMonthIncomeStatement.rifProductos ?? [],
      prevMonthIncomeStatement.rifGastos ?? [], prevMonthIncomeStatement.isrEjercicio ?? []
    ]) {
      for (const a of grp) prevAccMap.set(a.code, a);
    }
  }

  const { renderSectionHeader, renderRows, renderSubtotal } = crearFilasResultados({
    period, hideZeroAccounts, incomeStatement, mesSales, prevAccMap
  });

  return (
    <article className={c32}>
      <DeliverableHeader
        info={props}
        code="RES"
        title="Estado de Resultados Integral (NIF B-3) — Del Mes, Var. Mensual y Acum. Ejercicio"
        detail={<>{periodLabel} • Cifras en Pesos Mexicanos (MXN)</>}
      />

      <div className="space-y-3.5 text-xs">
        <TableShell
          caption={`Detalle del Estado de Resultados Integral NIF B-3 de ${company.name} — ${periodLabel}`}
          tableClassName="min-w-[680px] border border-slate-200 rounded-lg"
        >
          <thead>
            <tr className="bg-slate-100 border-b border-slate-200 font-bold uppercase text-[11px] text-slate-800">
              <th scope="col" className="px-3 py-1.5 text-left">Rubro Contable / Concepto</th>
              <th scope="col" className={c64}>Del Mes</th>
              <th scope="col" className={c64}>% Mes</th>
              <th scope="col" className={c64}>Mes Ant.</th>
              <th scope="col" className={c64} title="Variación Mensual (%)">Var. %</th>
              <th scope="col" className={c64}>Acum. Ejerc.</th>
              <th scope="col" className={c64}>% Acum.</th>
            </tr>
          </thead>
          <tbody className={c12}>
            {renderSectionHeader('(+) Ingresos Operativos (Ventas Netas)')}
            {renderRows(incomeStatement.ingresos, 'ACREEDORA')}
            {renderSubtotal('Total de Ingresos Netos', p?.totalIngresos ?? 0, pm?.totalIngresos ?? 0, incomeStatement.totalIngresos)}

            {renderSectionHeader('(-) Costo de Ventas y Servicios')}
            {renderRows(incomeStatement.costos, 'DEUDORA')}
            {renderSubtotal(incomeStatement.utilidadBruta < 0 ? '(=) Pérdida Bruta' : '(=) Utilidad Bruta', p?.utilidadBruta ?? 0, pm?.utilidadBruta ?? 0, incomeStatement.utilidadBruta, true)}

            {renderSectionHeader('(-) Gastos Generales de Operación y Administración')}
            {renderRows(incomeStatement.gastos, 'DEUDORA')}
            {renderSubtotal('Total de Gastos de Operación', p?.totalGastos ?? 0, pm?.totalGastos ?? 0, incomeStatement.totalGastos, false, true)}
            {renderSubtotal(utilOp < 0 ? '(=) Pérdida de Operación' : '(=) Utilidad de Operación', pUtilOp, pmUtilOp, utilOp, true)}

            {(rifProductos.length > 0 || rifGastos.length > 0 || Math.abs(rifNeto) >= 0.01) && (
              <>
                {renderSectionHeader('(+/-) Resultado Integral de Financiamiento (RIF: 702 − 701)')}
                {renderRows(rifProductos, 'ACREEDORA')}
                {renderRows(rifGastos, 'DEUDORA')}
                {renderSubtotal('(=) RIF Neto', pRifNeto, pmRifNeto, rifNeto)}
              </>
            )}

            {renderSubtotal(uai < 0 ? '(=) Pérdida antes de Impuestos (UAI)' : '(=) Utilidad antes de Impuestos (UAI)', pUai, pmUai, uai, true)}

            {((incomeStatement.isrEjercicio && incomeStatement.isrEjercicio.length > 0) || Math.abs(totalIsr) >= 0.01) && (
              <>
                {renderSectionHeader('(-) Provisión de Impuesto a la Utilidad (ISR Ejercicio - NIF D-4)')}
                {renderRows(incomeStatement.isrEjercicio ?? [], 'DEUDORA')}
                {renderSubtotal('Total ISR del Ejercicio', pIsr, pmIsr, totalIsr, false, true)}
              </>
            )}
          </tbody>
        </TableShell>

        <div className="p-4 rounded-xl bg-slate-900 text-white flex flex-wrap justify-between items-center gap-2 text-sm font-bold font-mono">
          <div>
            <span className="uppercase tracking-wide">{isLoss ? '(=) PÉRDIDA NETA DEL EJERCICIO:' : '(=) UTILIDAD NETA DEL EJERCICIO:'}</span>
            <div className="text-[11px] font-normal text-slate-300">
              Del Mes: {formatCurrency(p?.utilidadNeta ?? 0)} ({fmtPct(p?.utilidadNeta ?? 0, mesSales)}) • Mes Ant.: {formatCurrency(pm?.utilidadNeta ?? 0)} (<span title="Variación Mensual %">{fmtVarPct(p?.utilidadNeta ?? 0, pm?.utilidadNeta ?? 0, period)}</span>)
            </div>
          </div>
          <div className={`flex items-center gap-3 tabular-nums whitespace-nowrap ${isLoss ? 'text-red-400' : 'text-emerald-300'}`}>
            <span className="text-base">{formatCurrency(incomeStatement.utilidadNeta)}</span>
            <span className="text-xs">({fmtPct(incomeStatement.utilidadNeta, incomeStatement.totalIngresos)})</span>
          </div>
        </div>
      </div>

      <DeliverableSignaturesBlock {...props} />
    </article>
  );
}
