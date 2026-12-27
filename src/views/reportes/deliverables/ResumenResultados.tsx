import { formatCurrency } from '../../../lib/formatters';
import { TableShell } from '../../../components/ui';
import { DeliverableSignaturesBlock } from './DeliverableSignaturesBlock';
import type { prepararResultados } from './DeliverableResultadosDoc';
import { crearFilasResultados, fmtPct, fmtVarPct } from './filasResultados';
import { c105, c107, c115, c12, c158, c30, c32, c37, c38, c64, c77, c8 } from '../../../components/ui/cls';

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
    <article className={c32}>
      <div className={c30}>
        <div className={c115}>
          {logoDataUrl && (
            <img src={logoDataUrl} alt={`Logo ${firmName}`} width={160} height={48} loading="lazy" className={c105} />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold uppercase tracking-widest text-slate-600">{firmName}</div>
            <h2 className={c37}>{company.name}</h2>
            <div className={c158}>
              RFC: <span className={c38}>{company.rfc}</span> • {company.regimenFiscal}
            </div>
            <div className={c107}>
              Estado de Resultados Integral (NIF B-3) — Del Mes, Var. Mensual y Acum. Ejercicio
            </div>
            <div className={c8}>
              {periodLabel} • Cifras en Pesos Mexicanos (MXN)
              {selectedSegmentLabel && <> • <strong className="text-blue-900">Segmento: {selectedSegmentLabel}</strong></>}
            </div>
          </div>
        </div>
        <div className={c77}>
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
