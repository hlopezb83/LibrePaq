import { formatCurrency } from '../../../lib/formatters';
import { TableShell } from '../../../components/ui';
import { DeliverableSignaturesBlock } from './DeliverableSignaturesBlock';
import type { prepararResultados } from './DeliverableResultadosDoc';
import { crearFilasResultados, fmtPct, fmtVarPct } from './filasResultados';

export function ResumenResultados(estado: ReturnType<typeof prepararResultados>) {
  const {
    company, year, period, firmName, preparerName, logoDataUrl, issuanceCity, issuanceDate,
    hideZeroAccounts, incomeStatement, auditorName, auditorCedula, legalRepName,
    legalRepTitle, selectedSegmentLabel, periodLabel, p, pm, mesSales, utilOp, pUtilOp,
    pmUtilOp, rifProductos, rifGastos, rifNeto, pRifNeto, pmRifNeto, uai, pUai, pmUai,
    totalIsr, pIsr, pmIsr, isLoss, prevAccMap
  } = estado;

  const { renderSectionHeader, renderRows, renderSubtotal } = crearFilasResultados({
    period, hideZeroAccounts, incomeStatement, mesSales, prevAccMap
  });

  return (
    <article className="max-w-5xl mx-auto bg-white rounded-xl shadow-xs border border-slate-300 p-3.5 sm:p-6 space-y-5 print-page-break mb-8">
      <div className="border-b-2 border-slate-900 pb-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          {logoDataUrl && (
            <img src={logoDataUrl} alt={`Logo ${firmName}`} width={160} height={48} loading="lazy" className="max-h-12 w-auto object-contain rounded shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold uppercase tracking-widest text-slate-600">{firmName}</div>
            <h2 className="text-xl font-extrabold text-slate-900 uppercase tracking-tight mt-0.5 break-words">{company.name}</h2>
            <div className="text-xs font-mono text-slate-600">
              RFC: <span className="font-bold text-slate-900">{company.rfc}</span> • {company.regimenFiscal}
            </div>
            <div className="text-xs font-bold text-blue-900 mt-1 uppercase">
              Estado de Resultados Integral (NIF B-3) — Del Mes, Var. Mensual y Acum. Ejercicio
            </div>
            <div className="text-[11px] text-slate-600">
              {periodLabel} • Cifras en Pesos Mexicanos (MXN)
              {selectedSegmentLabel && <> • <strong className="text-blue-900">Segmento: {selectedSegmentLabel}</strong></>}
            </div>
          </div>
        </div>
        <div className="text-right text-[11px] text-slate-600 font-mono tabular-nums shrink-0">
          <div>Folio: DOC-RES-{year}-{String(period).padStart(2, '0')}</div>
          <div>{issuanceCity ? `${issuanceCity}, ` : ''}{issuanceDate}</div>
        </div>
      </div>

      <div className="space-y-3.5 text-xs">
        <TableShell
          caption={`Detalle del Estado de Resultados Integral NIF B-3 de ${company.name} — ${periodLabel}`}
          tableClassName="min-w-[680px] border border-slate-200 rounded-lg"
        >
          <thead>
            <tr className="bg-slate-100 border-b border-slate-200 font-bold uppercase text-[11px] text-slate-800">
              <th scope="col" className="px-3 py-1.5 text-left">Rubro Contable / Concepto</th>
              <th scope="col" className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">Del Mes</th>
              <th scope="col" className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">% Mes</th>
              <th scope="col" className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">Mes Ant.</th>
              <th scope="col" className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap" title="Variación Mensual (%)">Var. %</th>
              <th scope="col" className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">Acum. Ejerc.</th>
              <th scope="col" className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">% Acum.</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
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

      <DeliverableSignaturesBlock
        preparerName={preparerName}
        auditorName={auditorName}
        auditorCedula={auditorCedula}
        legalRepName={legalRepName}
        legalRepTitle={legalRepTitle}
      />
    </article>
  );
}
