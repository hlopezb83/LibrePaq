import { formatCurrency } from '../../../lib/formatters';
import {
  buildTopCounterpartyAging,
  computeDossierBankReconSummary
} from '../../../lib/excel-bancarios-cxc-sheets';
import { sumSatPrefixesFromTrialBalance } from '../../../lib/excel-deliverable-sheets';
import { formatBalanceCutoffLabel } from '../../../shared/date-utils';
import { fromCents, toCents } from '../../../shared/engine/invariants-and-math';
import type {
  AccountWithBalance,
  BankReconciliationResponse,
  Company,
  CxcCxpAgingResponse
} from '../../../shared/types';
import { TableShell } from '../../../components/ui';
import { DeliverableSignaturesBlock } from './DeliverableSignaturesBlock';

export function computeCxcCxpBalanzaTieOut(
  trialBalance: readonly AccountWithBalance[],
  agingData: CxcCxpAgingResponse
) {
  const cxcAuxCents = agingData.cxcItems.reduce((s, i) => s + toCents(i.saldoInsolutoMxn), 0);
  const cxpAuxCents = agingData.cxpItems.reduce((s, i) => s + toCents(i.saldoInsolutoMxn), 0);
  const balanza105Total = sumSatPrefixesFromTrialBalance(trialBalance, ['105'], 'DEUDORA');
  const balanza201Total = sumSatPrefixesFromTrialBalance(trialBalance, ['201'], 'ACREEDORA');
  return {
    cxcAuxTotal: fromCents(cxcAuxCents),
    cxpAuxTotal: fromCents(cxpAuxCents),
    balanza105Total,
    balanza201Total,
    cxcDiff: fromCents(toCents(balanza105Total) - cxcAuxCents),
    cxpDiff: fromCents(toCents(balanza201Total) - cxpAuxCents)
  };
}

interface DeliverableBancosCxcDocProps {
  company: Company;
  year: number;
  period: number;
  mesNombre: string;
  firmName: string;
  preparerName?: string;
  logoDataUrl?: string;
  issuanceCity?: string;
  issuanceDate: string;
  bankReconciliations?: BankReconciliationResponse[];
  agingData?: CxcCxpAgingResponse | null;
  trialBalance?: readonly AccountWithBalance[];
  auditorName: string;
  auditorCedula: string;
  legalRepName: string;
  legalRepTitle: string;
  selectedSegmentLabel?: string | null;
}

export function DeliverableBancosCxcDoc({
  company, year, period, mesNombre, firmName, preparerName, logoDataUrl,
  issuanceCity, issuanceDate, bankReconciliations = [], agingData, trialBalance = [],
  auditorName, auditorCedula, legalRepName, legalRepTitle, selectedSegmentLabel
}: DeliverableBancosCxcDocProps) {
  if (bankReconciliations.length === 0 && !agingData) return null;
  const cutoff = formatBalanceCutoffLabel(year, period, mesNombre);
  const TOP_COUNTERPARTY_LIMIT = 15;
  const MAX_PENDING_PDF_ROWS = 12;
  const topCxc = agingData ? buildTopCounterpartyAging(agingData.cxcItems, TOP_COUNTERPARTY_LIMIT) : [];
  const topCxp = agingData ? buildTopCounterpartyAging(agingData.cxpItems, TOP_COUNTERPARTY_LIMIT) : [];
  const tieOut = agingData && trialBalance.length > 0 ? computeCxcCxpBalanzaTieOut(trialBalance, agingData) : null;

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

      {bankReconciliations.map((recon) => {
        const s = computeDossierBankReconSummary(recon);
        const pendingRows = [
          ...s.pendingBank.map((l) => ({ origen: 'Banco No Reg.', fecha: l.fecha, ref: l.referencia, desc: l.descripcion, cargo: l.cargoBanco, abono: l.abonoBanco })),
          ...s.pendingBooks.map((b) => ({ origen: 'Libros Tránsito', fecha: b.fecha, ref: b.polizaFolio, desc: b.concepto, cargo: b.cargoContable, abono: b.abonoContable }))
        ];
        const visiblePending = pendingRows.slice(0, MAX_PENDING_PDF_ROWS);
        const hiddenPendingCount = Math.max(0, pendingRows.length - visiblePending.length);
        return (
          <section key={recon.account.id} className="border border-slate-200 rounded-lg overflow-hidden text-xs space-y-2 pb-2 avoid-page-break">
            <div className="bg-slate-100 px-3 py-1.5 font-bold uppercase text-[11px] text-slate-900 flex flex-wrap justify-between gap-2">
              <span>Conciliación Bancaria: {recon.account.code} — {recon.account.name}</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-700">
                {recon.summary.movimientosConciliados} conciliados • {s.pendingBank.length + s.pendingBooks.length} en tránsito
              </span>
            </div>
            <div className="px-3 grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono tabular-nums">
              <div className="rounded border border-slate-200 p-2.5 space-y-1 bg-slate-50/50">
                <div className="font-sans font-bold text-[11px] uppercase text-slate-600">Lado Banco</div>
                <div className="flex justify-between"><span>Saldo Edo. Cuenta:</span><span>{s.hasCapturedBankBalance ? formatCurrency(s.saldoEstadoCuenta) : 'Por capturar'}</span></div>
                <div className="flex justify-between"><span>(+) Dep. en Tránsito:</span><span className="text-emerald-800">{formatCurrency(s.cargosContablesEnTransito)}</span></div>
                <div className="flex justify-between"><span>(-) Pagos en Tránsito:</span><span className="text-red-700">-{formatCurrency(s.abonosContablesEnTransito)}</span></div>
                <div className="flex justify-between font-bold border-t border-slate-200 pt-1">
                  <span>(=) Conciliado Banco:</span><span>{s.hasCapturedBankBalance ? formatCurrency(s.saldoConciliadoBanco) : 'Pendiente'}</span>
                </div>
              </div>
              <div className="rounded border border-slate-200 p-2.5 space-y-1 bg-slate-50/50">
                <div className="font-sans font-bold text-[11px] uppercase text-slate-600">Lado Libros</div>
                <div className="flex justify-between"><span>Saldo Final Libros:</span><span>{formatCurrency(s.saldoFinalLibros)}</span></div>
                <div className="flex justify-between"><span>(+) Dep. Banco No Reg.:</span><span className="text-emerald-800">{formatCurrency(s.depositosBancoNoRegistrados)}</span></div>
                <div className="flex justify-between"><span>(-) Cargos Banco No Reg.:</span><span className="text-red-700">-{formatCurrency(s.cargosBancoNoRegistrados)}</span></div>
                <div className="flex justify-between font-bold border-t border-slate-200 pt-1">
                  <span>(=) Conciliado Libros:</span><span>{formatCurrency(s.saldoConciliadoLibros)}</span>
                </div>
              </div>
            </div>
            <div className="px-3">
              <div className={`rounded border px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums text-[11px] font-bold ${
                !s.hasCapturedBankBalance
                  ? 'border-slate-200 bg-slate-50 text-slate-700'
                  : s.isCuadrada
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-red-200 bg-red-50 text-red-900'
              }`}>
                <span className="font-sans uppercase text-[11px]">
                  Diferencia Bilateral (Banco − Libros) · {s.isCuadrada ? 'CUADRADA' : s.hasCapturedBankBalance ? 'CON DIFERENCIA' : 'SIN SALDO BANCO'}
                </span>
                <span>{s.hasCapturedBankBalance ? formatCurrency(s.diferenciaCuadre) : 'Pendiente'}</span>
              </div>
            </div>
            {pendingRows.length > 0 && (
              <div className="px-3">
                <TableShell
                  caption={`Partidas en tránsito de ${recon.account.code} ${recon.account.name}`}
                  tableClassName="font-mono tabular-nums text-[11px]"
                >
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 font-sans text-[11px] uppercase text-slate-600">
                      <th scope="col" className="text-left py-1 px-2">Origen</th>
                      <th scope="col" className="text-left py-1 px-2">Fecha</th>
                      <th scope="col" className="text-left py-1 px-2">Ref. / Póliza</th>
                      <th scope="col" className="text-left py-1 px-2">Concepto</th>
                      <th scope="col" className="text-right py-1 px-2">Cargo</th>
                      <th scope="col" className="text-right py-1 px-2">Abono</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visiblePending.map((r, idx) => (
                      <tr key={`${r.origen}-${r.ref}-${idx}`}>
                        <td className="py-1 px-2 font-sans text-slate-700 whitespace-nowrap">{r.origen}</td>
                        <td className="py-1 px-2 whitespace-nowrap">{r.fecha}</td>
                        <td className="py-1 px-2 whitespace-nowrap">{r.ref}</td>
                        <td className="py-1 px-2 font-sans text-slate-700 truncate max-w-[240px]">{r.desc}</td>
                        <td className="py-1 px-2 text-right">{r.cargo > 0 ? formatCurrency(r.cargo) : '—'}</td>
                        <td className="py-1 px-2 text-right">{r.abono > 0 ? formatCurrency(r.abono) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
                {hiddenPendingCount > 0 && (
                  <p className="mt-1 text-[11px] font-sans tabular-nums text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                    Se muestran <span className="font-mono tabular-nums font-semibold">{visiblePending.length}</span> de{' '}
                    <span className="font-mono tabular-nums font-semibold">{pendingRows.length}</span> partidas en tránsito (
                    <span className="font-mono tabular-nums font-semibold">{hiddenPendingCount}</span> partida(s) adicionales fuera de esta vista PDF; consulta el detalle completo en Excel/CSV).
                  </p>
                )}
              </div>
            )}
          </section>
        );
      })}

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
