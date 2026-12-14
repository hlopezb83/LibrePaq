import { TableShell } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { getMomVarianceColorClass } from './deliverables/DeliverableResultadosDoc';
import type { AccountWithBalance } from '../../shared/types';
import { fmtPct, fmtVarPct, signedMes, signedYtd } from './estadoResultadosHelpers';
import type { useResultadosComparativos } from './EstadoResultadosTab';

type Estado = ReturnType<typeof useResultadosComparativos>;

type Props = {
  estado: Estado;
};

export function TablaResultadosComparativos({
  estado
}: Props) {
  const {
    company, onSelectAccount, effectivePeriod, periodLabel, isLoadingPrevMonth, er, p, pm,
    mesSales, utilidadOperativa, pUtilidadOperativa, pmUtilOp, rifProductos, rifGastos,
    rifNeto, pRifNeto, pmRifNeto, uai, pUai, pmUai, totalIsr, pIsr, pmIsr, prevAccMap
  } = estado;
  const numCellClass = 'py-1.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-[11px]';
  const getVarColor = (mesVal: number, prevMesVal: number, inverse = false) =>
    Math.abs(prevMesVal) < 0.01 ? 'text-slate-600' : getMomVarianceColorClass(mesVal, prevMesVal, effectivePeriod, inverse);

  const renderSectionHeader = (title: string) => (
    <tr className="bg-slate-50 border-y border-slate-200">
      <th colSpan={7} scope="colgroup" className="py-1.5 px-3 text-left text-xs font-bold uppercase tracking-wider text-slate-800">
        {title}
      </th>
    </tr>
  );

  const renderRows = (items: AccountWithBalance[], expected: 'ACREEDORA' | 'DEUDORA') =>
    items.length === 0 ? (
      <tr>
        <td colSpan={7} className="text-xs text-slate-600 italic px-3 py-1.5">
          Sin movimientos acumulados en este rubro.
        </td>
      </tr>
    ) : (
      items.map((acc) => {
        const ytdVal = signedYtd(acc, expected);
        const mesVal = signedMes(acc, expected);
        const prevAcc = prevAccMap.get(acc.code);
        const prevMesVal = prevAcc ? signedMes(prevAcc, expected) : 0;
        return (
          <tr key={acc.id} className="hover:bg-blue-50/40 transition">
            <td className={`py-1.5 pr-3 text-xs ${acc.level === 2 ? 'pl-3 font-bold text-slate-900' : 'pl-7 text-slate-700'}`}>
              <button
                type="button"
                onClick={() => onSelectAccount(acc.id)}
                title={`Ver auxiliar de ${acc.code} — ${acc.name}`}
                className="text-left cursor-pointer hover:underline"
              >
                <span className="font-mono mr-2 text-blue-800 underline decoration-dotted whitespace-nowrap">{acc.code}</span>
                {acc.name}
              </button>
            </td>
            <td className={`${numCellClass} ${mesVal < 0 ? 'text-red-700' : 'text-slate-600'}`}>{formatCurrency(mesVal)}</td>
            <td className={`${numCellClass} text-slate-600`}>{fmtPct(mesVal, mesSales)}</td>
            <td className={`${numCellClass} text-slate-700`}>{isLoadingPrevMonth ? '—' : formatCurrency(prevMesVal)}</td>
            <td
              className={`${numCellClass} ${getVarColor(mesVal, prevMesVal, expected === 'DEUDORA')}`}
              title={effectivePeriod === 13 ? 'No aplica variación mensual en Periodo 13 (Cierre)' : 'Variación Mensual (%)'}
            >
              {fmtVarPct(mesVal, prevMesVal, effectivePeriod, isLoadingPrevMonth)}
            </td>
            <td className={`${numCellClass} ${ytdVal < 0 ? 'text-red-700' : 'text-slate-900'}`}>{formatCurrency(ytdVal)}</td>
            <td className={`${numCellClass} text-slate-600`}>{fmtPct(ytdVal, er.totalIngresos)}</td>
          </tr>
        );
      })
    );

  const renderSubtotal = (label: string, mesVal: number, prevMesVal: number, ytdVal: number, highlight = false, inverse = false) => (
    <tr className={`border-t border-slate-300 font-bold text-xs ${highlight ? 'bg-slate-50 text-slate-900' : 'text-slate-800'}`}>
      <th scope="row" className="py-2 px-3 text-left">{label}</th>
      <td className={`${numCellClass} ${mesVal < 0 ? 'text-red-700' : 'text-slate-700'}`}>{formatCurrency(mesVal)}</td>
      <td className={`${numCellClass} text-slate-600`}>{fmtPct(mesVal, mesSales)}</td>
      <td className={`${numCellClass} text-slate-600`}>{isLoadingPrevMonth ? '—' : formatCurrency(prevMesVal)}</td>
      <td
        className={`${numCellClass} ${getVarColor(mesVal, prevMesVal, inverse)}`}
        title={effectivePeriod === 13 ? 'No aplica variación mensual en Periodo 13 (Cierre)' : 'Variación Mensual (%)'}
      >
        {fmtVarPct(mesVal, prevMesVal, effectivePeriod, isLoadingPrevMonth)}
      </td>
      <td className={`${numCellClass} ${ytdVal < 0 ? 'text-red-700' : 'text-slate-900'}`}>{formatCurrency(ytdVal)}</td>
      <td className={`${numCellClass} ${ytdVal < 0 ? 'text-red-700' : 'text-emerald-800'}`}>{fmtPct(ytdVal, er.totalIngresos)}</td>
    </tr>
  );
  return (
    <TableShell stickyHeader caption={`Estado de Resultados Integral NIF B-3 de ${company.name} — ${periodLabel}`} tableClassName="min-w-[700px] border border-slate-200 rounded-xl">
      <thead>
        <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-700">
          <th scope="col" className="py-2 px-3 text-left">Rubro Contable / Concepto</th>
          <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">Del Mes</th>
          <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">% Mes</th>
          <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">Mes Ant.</th>
          <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap" title="Variación Mensual (%)">Var. %</th>
          <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">Acum. Ejerc.</th>
          <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">% Acum.</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {renderSectionHeader('(+) Ingresos Operativos (Ventas Netas)')}
        {renderRows(er.ingresos, 'ACREEDORA')}
        {renderSubtotal('Total de Ingresos Netos', p?.totalIngresos ?? 0, pm?.totalIngresos ?? 0, er.totalIngresos)}

        {renderSectionHeader('(-) Costo de Ventas y Servicios')}
        {renderRows(er.costos, 'DEUDORA')}
        {renderSubtotal(er.utilidadBruta < 0 ? '(=) Pérdida Bruta' : '(=) Utilidad Bruta', p?.utilidadBruta ?? 0, pm?.utilidadBruta ?? 0, er.utilidadBruta, true)}

        {renderSectionHeader('(-) Gastos Generales de Operación y Administración')}
        {renderRows(er.gastos, 'DEUDORA')}
        {renderSubtotal('Total de Gastos de Operación', p?.totalGastos ?? 0, pm?.totalGastos ?? 0, er.totalGastos, false, true)}
        {renderSubtotal(utilidadOperativa < 0 ? '(=) Pérdida de Operación' : '(=) Utilidad de Operación', pUtilidadOperativa, pmUtilOp, utilidadOperativa, true)}

        {(rifProductos.length > 0 || rifGastos.length > 0 || Math.abs(rifNeto) >= 0.01 || Math.abs(pRifNeto) >= 0.01) && (
          <>
            {renderSectionHeader('(+/-) Resultado Integral de Financiamiento (RIF: 702 − 701)')}
            {rifProductos.length > 0 && renderRows(rifProductos, 'ACREEDORA')}
            {rifGastos.length > 0 && renderRows(rifGastos, 'DEUDORA')}
            {renderSubtotal('(=) Resultado Integral de Financiamiento (RIF Neto)', pRifNeto, pmRifNeto, rifNeto)}
          </>
        )}

        {renderSubtotal(uai < 0 ? '(=) Pérdida antes de Impuestos (UAI)' : '(=) Utilidad antes de Impuestos (UAI)', pUai, pmUai, uai, true)}

        {((er.isrEjercicio && er.isrEjercicio.length > 0) || Math.abs(totalIsr) >= 0.01) && (
          <>
            {renderSectionHeader('(-) Provisión de Impuesto a la Utilidad (ISR Ejercicio - NIF D-4)')}
            {renderRows(er.isrEjercicio ?? [], 'DEUDORA')}
            {renderSubtotal('Total ISR del Ejercicio', pIsr, pmIsr, totalIsr, false, true)}
          </>
        )}
      </tbody>
    </TableShell>
  );
}
