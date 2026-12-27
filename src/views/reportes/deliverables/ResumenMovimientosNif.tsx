import { formatCurrency } from '../../../lib/formatters';
import { TableShell } from '../../../components/ui';
import { DeliverableSignaturesBlock } from './DeliverableSignaturesBlock';
import type { prepararFlujosNif } from './DeliverableNifSummaryDoc';
import { EfectivoDelPeriodo } from './EfectivoDelPeriodo';
import { c105, c107, c115, c12, c158, c172, c21, c30, c32, c37, c38, c47, c77 } from '../../../components/ui/cls';

export function ResumenMovimientosNif(estado: ReturnType<typeof prepararFlujosNif>) {
  const {
    company, year, period, firmName, preparerName, logoDataUrl, issuanceCity, issuanceDate,
    agingData, auditorName, auditorCedula, legalRepName, legalRepTitle, selectedSegmentLabel,
    equityChanges, cutoff
  } = estado;

  return (
    <article className={c32}>
      <div className={c30}>
        <div className={c115}>
          {logoDataUrl && (
            <img src={logoDataUrl} alt={`Logo ${firmName}`} width={160} height={48} loading="lazy" className={c105} />
          )}
          <div className="min-w-0 flex-1">
            <div className={c47}>{firmName}</div>
            <h2 className={c37}>{company.name}</h2>
            <div className={c158}>
              RFC: <span className={c38}>{company.rfc}</span> • {cutoff}
              {selectedSegmentLabel && <> • <strong className="font-sans text-blue-900">Segmento: {selectedSegmentLabel}</strong></>}
            </div>
            <div className={c107}>
              Flujos de Efectivo (NIF B-2), Capital Contable (NIF B-4) y Antigüedad CxC/CxP
            </div>
          </div>
        </div>
        <div className={c77}>
          <div>Folio: DOC-NIF-{year}-{String(period).padStart(2, '0')}</div>
          <div>{issuanceCity ? `${issuanceCity}, ` : ''}{issuanceDate}</div>
        </div>
      </div>

      <EfectivoDelPeriodo estado={estado} />

      <section className="border border-slate-200 rounded-lg overflow-hidden text-xs">
        <div className={c172}>
          2. Estado de Cambios en el Capital Contable (NIF B-4)
        </div>
        <TableShell caption="Estado de Cambios en el Capital Contable (NIF B-4)">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-700">
              <th scope="col" className="text-left px-2.5 py-1.5">Concepto</th>
              {equityChanges.columns.map((c) => (
                <th scope="col" key={c.key} className={c21}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
            {equityChanges.rows.map((r) => (
              <tr key={r.id} className={r.rowType !== 'MOVEMENT' ? 'bg-slate-50 font-bold text-slate-900' : 'text-slate-700'}>
                <th scope="row" className="text-left font-sans font-normal px-2.5 py-1.5">{r.concepto}</th>
                <td className={c21}>{formatCurrency(r.capitalSocial)}</td>
                <td className={c21}>{formatCurrency(r.reservaLegal)}</td>
                <td className={c21}>{formatCurrency(r.resultadosAcumulados)}</td>
                <td className={c21}>{formatCurrency(r.resultadoEjercicio)}</td>
                <td className="text-right px-2.5 py-1.5 font-bold whitespace-nowrap">{formatCurrency(r.total)}</td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      </section>

      {agingData && (
        <section className="border border-slate-200 rounded-lg overflow-hidden text-xs avoid-page-break">
          <div className="bg-slate-100 px-3 py-1.5 font-bold uppercase text-[11px] text-slate-900 flex justify-between gap-2">
            <span>3. Antigüedad de Saldos PPD (CxC Clientes y CxP Proveedores)</span>
            <span className="font-mono text-[11px] text-slate-600 shrink-0">Corte: {agingData.asOfDate}</span>
          </div>
          {selectedSegmentLabel && (
            <div className="bg-amber-50 border-b border-amber-200 px-3 py-1 text-[11px] font-medium text-amber-900">
              Aviso (Segmento {selectedSegmentLabel}): Cifras consolidadas a nivel RFC (no segmentables).
            </div>
          )}
          <TableShell
            caption="Antigüedad de Saldos PPD (CxC y CxP)"
            tableClassName="font-mono tabular-nums"
          >
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-700 font-sans">
                <th scope="col" className="text-left px-3 py-1.5">Cartera</th>
                <th scope="col" className={c21}>0–30 días</th>
                <th scope="col" className={c21}>31–60 días</th>
                <th scope="col" className={c21}>61–90 días</th>
                <th scope="col" className={c21}>+90 días</th>
                <th scope="col" className="text-right px-3 py-1.5 whitespace-nowrap">Saldo Total</th>
              </tr>
            </thead>
            <tbody className={c12}>
              <tr>
                <th scope="row" className="text-left font-sans font-semibold px-3 py-1.5 whitespace-nowrap">CxC Clientes ({agingData.cxcItems.length})</th>
                <td className={c21}>{formatCurrency(agingData.cxcBuckets['0_30'])}</td>
                <td className={c21}>{formatCurrency(agingData.cxcBuckets['31_60'])}</td>
                <td className={c21}>{formatCurrency(agingData.cxcBuckets['61_90'])}</td>
                <td className="text-right px-2.5 py-1.5 text-red-700 whitespace-nowrap">{formatCurrency(agingData.cxcBuckets['90_PLUS'])}</td>
                <td className="text-right px-3 py-1.5 font-bold text-blue-900 whitespace-nowrap">{formatCurrency(agingData.cxcTotal)}</td>
              </tr>
              <tr>
                <th scope="row" className="text-left font-sans font-semibold px-3 py-1.5 whitespace-nowrap">CxP Proveedores ({agingData.cxpItems.length})</th>
                <td className={c21}>{formatCurrency(agingData.cxpBuckets['0_30'])}</td>
                <td className={c21}>{formatCurrency(agingData.cxpBuckets['31_60'])}</td>
                <td className={c21}>{formatCurrency(agingData.cxpBuckets['61_90'])}</td>
                <td className="text-right px-2.5 py-1.5 text-red-700 whitespace-nowrap">{formatCurrency(agingData.cxpBuckets['90_PLUS'])}</td>
                <td className="text-right px-3 py-1.5 font-bold text-slate-900 whitespace-nowrap">{formatCurrency(agingData.cxpTotal)}</td>
              </tr>
            </tbody>
          </TableShell>
        </section>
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
