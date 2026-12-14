import { formatCurrency } from '../../../lib/formatters';
import { TableShell } from '../../../components/ui';
import { DeliverableSignaturesBlock } from './DeliverableSignaturesBlock';
import type { prepararBancosCartera } from './DeliverableBancosCxcDoc';
import { ConciliacionesDelInforme } from './ConciliacionesDelInforme';

export function ResumenBancosCartera(estado: NonNullable<ReturnType<typeof prepararBancosCartera>>) {
  const {
    company, year, period, firmName, preparerName, logoDataUrl, issuanceCity, issuanceDate,
    agingData, auditorName, auditorCedula, legalRepName, legalRepTitle, selectedSegmentLabel,
    cutoff, TOP_COUNTERPARTY_LIMIT, topCxc, topCxp, tieOut
  } = estado;

  return (
    <article className="max-w-5xl mx-auto bg-white rounded-xl shadow-xs border border-slate-300 p-3.5 sm:p-6 space-y-5 print-page-break mb-8">
      <div className="border-b-2 border-slate-900 pb-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          {logoDataUrl && (
            <img src={logoDataUrl} alt={`Logo ${firmName}`} width={160} height={48} loading="lazy" className="max-h-12 w-auto object-contain rounded shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold uppercase tracking-widest text-slate-600 break-words">{firmName}</div>
            <h2 className="text-xl font-extrabold text-slate-900 uppercase tracking-tight mt-0.5 break-words">{company.name}</h2>
            <div className="text-xs font-mono text-slate-600">
              RFC: <span className="font-bold text-slate-900">{company.rfc}</span> • {cutoff}
              {selectedSegmentLabel && <> • <strong className="font-sans text-blue-900">Segmento: {selectedSegmentLabel}</strong></>}
            </div>
            <div className="text-xs font-bold text-blue-900 mt-1 uppercase">
              Conciliación Bancaria Bilateral, Partidas en Tránsito y Top CxC/CxP Vencidos
            </div>
          </div>
        </div>
        <div className="text-right text-[11px] text-slate-600 font-mono tabular-nums shrink-0">
          <div>Folio: DOC-BCX-{year}-{String(period).padStart(2, '0')}</div>
          <div>{issuanceCity ? `${issuanceCity}, ` : ''}{issuanceDate}</div>
        </div>
      </div>

      {selectedSegmentLabel && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          Filtro activo ({selectedSegmentLabel}): Cifras consolidadas a nivel RFC (no segmentables).
        </div>
      )}

      <ConciliacionesDelInforme estado={estado} />

      {tieOut && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono tabular-nums avoid-page-break">
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-1">
            <div className="font-sans font-bold text-[11px] uppercase text-slate-700">Amarre CxC vs Balanza (105 Clientes)</div>
            <div className="flex justify-between"><span>Auxiliar CxC:</span><span>{formatCurrency(tieOut.cxcAuxTotal)}</span></div>
            <div className="flex justify-between"><span>Balanza (105):</span><span>{formatCurrency(tieOut.balanza105Total)}</span></div>
            <div className={`flex justify-between font-bold border-t border-slate-200 pt-1 ${Math.abs(tieOut.cxcDiff) < 0.05 ? 'text-emerald-800' : 'text-amber-800'}`}>
              <span>Diferencia:</span><span>{formatCurrency(tieOut.cxcDiff)}</span>
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-1">
            <div className="font-sans font-bold text-[11px] uppercase text-slate-700">Amarre CxP vs Balanza (201 Proveedores)</div>
            <div className="flex justify-between"><span>Auxiliar CxP:</span><span>{formatCurrency(tieOut.cxpAuxTotal)}</span></div>
            <div className="flex justify-between"><span>Balanza (201):</span><span>{formatCurrency(tieOut.balanza201Total)}</span></div>
            <div className={`flex justify-between font-bold border-t border-slate-200 pt-1 ${Math.abs(tieOut.cxpDiff) < 0.05 ? 'text-emerald-800' : 'text-amber-800'}`}>
              <span>Diferencia:</span><span>{formatCurrency(tieOut.cxpDiff)}</span>
            </div>
          </div>
        </div>
      )}

      {agingData && (topCxc.length > 0 || topCxp.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <section className="border border-slate-200 rounded-lg overflow-hidden avoid-page-break min-w-0">
            <div className="bg-slate-100 px-3 py-1.5 font-bold uppercase text-[11px] text-slate-900">
              Top {TOP_COUNTERPARTY_LIMIT} Clientes por Saldo / Vencimiento (CxC)
            </div>
            <TableShell
              caption={`Top ${TOP_COUNTERPARTY_LIMIT} clientes por saldo y vencimiento`}
              tableClassName="font-mono tabular-nums text-[11px]"
            >
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-sans text-[11px] uppercase text-slate-600">
                  <th scope="col" className="text-left py-1 px-2">Cliente</th>
                  <th scope="col" className="text-right py-1 px-2">Días</th>
                  <th scope="col" className="text-right py-1 px-2">&gt;30d</th>
                  <th scope="col" className="text-right py-1 px-2">Saldo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {topCxc.length === 0 ? (
                  <tr><td colSpan={4} className="py-2 px-2 text-center font-sans text-slate-600">Sin saldos pendientes.</td></tr>
                ) : topCxc.map((c) => (
                  <tr key={`${c.rfc}-${c.nombre}`}>
                    <td className="py-1 px-2 font-sans text-slate-800 truncate max-w-[170px]" title={`${c.rfc} · ${c.nombre}`}>{c.nombre}</td>
                    <td className="py-1 px-2 text-right whitespace-nowrap">{c.maxDaysPast}d</td>
                    <td className="py-1 px-2 text-right text-red-700 whitespace-nowrap">{formatCurrency(c.vencidoMas30Mxn)}</td>
                    <td className="py-1 px-2 text-right font-bold whitespace-nowrap">{formatCurrency(c.saldoInsolutoMxn)}</td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          </section>

          <section className="border border-slate-200 rounded-lg overflow-hidden avoid-page-break min-w-0">
            <div className="bg-slate-100 px-3 py-1.5 font-bold uppercase text-[11px] text-slate-900">
              Top {TOP_COUNTERPARTY_LIMIT} Proveedores por Saldo / Vencimiento (CxP)
            </div>
            <TableShell
              caption={`Top ${TOP_COUNTERPARTY_LIMIT} proveedores por saldo y vencimiento`}
              tableClassName="font-mono tabular-nums text-[11px]"
            >
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-sans text-[11px] uppercase text-slate-600">
                  <th scope="col" className="text-left py-1 px-2">Proveedor</th>
                  <th scope="col" className="text-right py-1 px-2">Días</th>
                  <th scope="col" className="text-right py-1 px-2">&gt;30d</th>
                  <th scope="col" className="text-right py-1 px-2">Saldo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {topCxp.length === 0 ? (
                  <tr><td colSpan={4} className="py-2 px-2 text-center font-sans text-slate-600">Sin saldos pendientes.</td></tr>
                ) : topCxp.map((p) => (
                  <tr key={`${p.rfc}-${p.nombre}`}>
                    <td className="py-1 px-2 font-sans text-slate-800 truncate max-w-[170px]" title={`${p.rfc} · ${p.nombre}`}>{p.nombre}</td>
                    <td className="py-1 px-2 text-right whitespace-nowrap">{p.maxDaysPast}d</td>
                    <td className="py-1 px-2 text-right text-red-700 whitespace-nowrap">{formatCurrency(p.vencidoMas30Mxn)}</td>
                    <td className="py-1 px-2 text-right font-bold whitespace-nowrap">{formatCurrency(p.saldoInsolutoMxn)}</td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          </section>
        </div>
      )}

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
